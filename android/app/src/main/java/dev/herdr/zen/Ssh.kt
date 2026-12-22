package dev.herdr.zen

import com.jcraft.jsch.ChannelExec
import com.jcraft.jsch.HostKey
import com.jcraft.jsch.HostKeyRepository
import com.jcraft.jsch.JSch
import com.jcraft.jsch.Session
import com.jcraft.jsch.UserInfo
import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.IOException
import java.io.OutputStream
import java.net.SocketTimeoutException
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.ExecutionException
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener

data class Host(val address: String, val port: Int, val user: String, val fingerprint: String)

private const val COMMAND = "python3 -I \"\$HOME/.local/share/herdr-zen/bridge.py\""
internal const val CONNECT_MS = 15_000

internal fun attachCommand(target: Target): String {
    require(target.project.matches(Regex("[A-Za-z0-9_.-]{1,256}")))
    require(target.terminal.matches(Regex("t[0-9a-z]+")))
    return "$COMMAND attach '${target.project}' '${target.terminal}'"
}

// One immutable repository per session. JSch checks the wire-format key before authentication.
internal class PinnedHostKeys(fingerprint: String) : HostKeyRepository {
    private val expected: ByteArray

    init {
        val pin = fingerprint.trim()
        require(pin.matches(Regex("SHA256:[A-Za-z0-9+/]{43}=?"))) {
            "Expected SSH SHA256 fingerprint"
        }
        val encoded = pin.substringAfter(':').removeSuffix("=")
        expected = Base64.getDecoder().decode(encoded)
        require(Base64.getEncoder().withoutPadding().encodeToString(expected) == encoded) {
            "Invalid SSH SHA256 fingerprint"
        }
    }

    override fun check(host: String, key: ByteArray): Int {
        val actual = MessageDigest.getInstance("SHA-256").digest(key)
        return if (MessageDigest.isEqual(expected, actual)) HostKeyRepository.OK
        else HostKeyRepository.CHANGED
    }

    override fun getHostKey(): Array<HostKey> = emptyArray()

    override fun getHostKey(host: String?, type: String?): Array<HostKey> = emptyArray()

    override fun getKnownHostsRepositoryID() = "pinned SHA256 fingerprint"

    override fun add(key: HostKey?, ui: UserInfo?) = Unit

    override fun remove(host: String?, type: String?) = Unit

    override fun remove(host: String?, type: String?, key: ByteArray?) = Unit
}

class Ssh : Closeable {
    private val session = AtomicReference<Session?>()

    @Synchronized
    fun connect(host: Host, password: String, privateKey: ByteArray?) {
        close()
        require(host.address.isNotBlank() && host.user.isNotBlank() && host.port in 1..65535)
        val jsch = JSch()
        jsch.setHostKeyRepository(PinnedHostKeys(host.fingerprint))
        val next = jsch.getSession(host.user, host.address, host.port)
        next.setConfig("StrictHostKeyChecking", "yes")
        next.setServerAliveInterval(20000)
        next.setServerAliveCountMax(3)
        next.setConfig(
            "PreferredAuthentications",
            if (privateKey == null) "password" else "publickey",
        )
        session.set(next)
        val secret = password.toByteArray()
        try {
            if (privateKey == null) {
                next.setPassword(secret)
            } else {
                val key = privateKey.copyOf()
                try {
                    jsch.addIdentity("memory", key, null, secret.takeIf { it.isNotEmpty() })
                } finally {
                    key.fill(0)
                }
            }
            if (session.get() !== next) throw IOException("SSH closed")
            next.connect(CONNECT_MS)
            if (session.get() !== next) throw IOException("SSH closed")
        } catch (e: Exception) {
            session.compareAndSet(next, null)
            next.disconnect()
            throw e
        } finally {
            secret.fill(0)
            jsch.removeAllIdentity()
        }
    }

    // A PTY belongs to its caller, not to the synchronized request/response path.
    internal fun terminal(target: Target): ChannelExec {
        val command = attachCommand(target)
        val active =
            session.get()?.takeIf { it.isConnected } ?: throw IOException("SSH not connected")
        return (active.openChannel("exec") as ChannelExec).apply {
            setCommand(command)
            setPty(true)
            setPtyType("xterm-256color")
        }
    }

    @Synchronized
    fun request(input: JSONObject): JSONObject {
        val active =
            session.get()?.takeIf { it.isConnected } ?: throw IOException("SSH not connected")
        val payload = input.toString().toByteArray()
        if (payload.size > 65_536) throw IOException("Bridge request too large")
        // Bound the entire exchange, including channel setup and stalled SSH writes.
        val task = FutureTask {
            val channel = active.openChannel("exec") as ChannelExec
            val output = BridgeOutput()
            try {
                channel.setCommand(COMMAND)
                channel.setInputStream(payload.inputStream()) // JSch sends EOF when exhausted.
                channel.setOutputStream(output)
                channel.connect(CONNECT_MS)
                while (!channel.isClosed) {
                    if (session.get() !== active || !active.isConnected)
                        throw IOException("SSH closed")
                    Thread.sleep(10)
                }
                output.result(channel.exitStatus)
            } finally {
                channel.disconnect()
            }
        }
        thread(name = "bridge-request", isDaemon = true) { task.run() }
        try {
            return task.get(30, TimeUnit.SECONDS)
        } catch (e: ExecutionException) {
            throw e.cause ?: e
        } catch (e: TimeoutException) {
            throw SocketTimeoutException("SSH bridge timed out")
        } finally {
            if (task.cancel(true)) close()
        }
    }

    // Never wait on the request monitor or perform network I/O on the UI thread.
    override fun close() {
        val old = session.getAndSet(null) ?: return
        thread(name = "ssh-close", isDaemon = true) { old.disconnect() }
    }
}

// bridge.py allows 1,000,000 bytes of JSON plus its terminating newline.
internal class BridgeOutput(private val limit: Int = 1_000_001) : OutputStream() {
    private val bytes = ByteArrayOutputStream()
    private var overflow = false

    private fun checkSpace(count: Int) {
        if (overflow || count > limit - bytes.size()) {
            overflow = true
            throw IOException("Bridge response too large")
        }
    }

    @Synchronized
    override fun write(value: Int) {
        checkSpace(1)
        bytes.write(value)
    }

    @Synchronized
    override fun write(data: ByteArray, offset: Int, length: Int) {
        checkSpace(length)
        bytes.write(data, offset, length)
    }

    @Synchronized
    fun result(status: Int): JSONObject {
        checkSpace(0) // JSch may consume a stream exception on its reader thread.
        if (status != 0)
            throw IOException("Check Python and the installed Zen bridge (exit $status)")
        val text =
            Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes.toByteArray())).toString()
        val tokens = JSONTokener(text)
        val response =
            try {
                val obj = JSONObject(tokens)
                if ('\u0000' in text || tokens.nextClean() != '\u0000')
                    throw IOException("Trailing bridge data")
                obj
            } catch (e: JSONException) {
                throw IOException("Invalid bridge response")
            }
        if (!response.optBoolean("ok", true) || !response.isNull("error"))
            throw IOException(
                when (response.optString("error")) {
                    "TODO.md changed; refresh first" -> "TODO.md changed on the host"
                    "Terminal no longer live in this project" -> "Terminal closed or moved"
                    "Agent session changed; refresh first" -> "The conversation changed"
                    "No project directory" -> "Set a folder for this project in Herdr"
                    "Response too large" -> "Project snapshot exceeds 1 MB"
                    else -> "Host rejected the request"
                }
            )
        return response
    }
}
