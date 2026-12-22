package dev.herdr.zen

import com.jcraft.jsch.HostKeyRepository
import java.io.IOException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class SshTest {
    @Test
    fun savedHostsCannotProducePathSeparators() {
        assertEquals("zen.a+b_c=", vaultAlias("a+b/c="))
        assertEquals("zen.a+b=", vaultAlias("a+b="))
    }

    @Test
    fun discoveryRejectsBeforeAuthenticationAndCapturesOnlyFingerprint() {
        val probe = HostKeyProbe()
        assertEquals(null, probe.fingerprint)
        assertEquals(HostKeyRepository.NOT_INCLUDED, probe.check("host", "abc".toByteArray()))
        assertEquals(pin, probe.fingerprint)
    }

    @Test
    fun trustBelongsToMachineAndPortEvenWhenUserChanges() {
        val h = Host("box", 22, "alice", pin)
        assertEquals(pin, knownPin(h.copy(user = "bob"), listOf(h)))
        assertEquals(null, knownPin(h.copy(port = 23), listOf(h)))
        assertEquals(null, knownPin(h.copy(address = "another"), listOf(h)))
        assertThrows(IllegalStateException::class.java) {
            knownPin(h, listOf(h, h.copy(fingerprint = "changed")))
        }
    }

    // OpenSSH encoding of SHA-256 over the raw test blob "abc".
    private val pin = "SHA256:ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0"

    @Test
    fun onlyThePinnedBlobIsAccepted() {
        val keys = PinnedHostKeys(pin)
        assertEquals(HostKeyRepository.OK, keys.check("[host]:2222", "abc".toByteArray()))
        repeat(2) {
            assertEquals(HostKeyRepository.CHANGED, keys.check("host", "abd".toByteArray()))
        }
        assertEquals(
            HostKeyRepository.CHANGED,
            PinnedHostKeys(pin.replace("ung", "Ung")).check("host", "abc".toByteArray()),
        )
    }

    @Test
    fun invalidPinsFailBeforeConnecting() {
        for (bad in listOf("", "MD5:abc", pin.dropLast(1), "$pin!", pin.replace('+', '-'))) {
            assertThrows(IllegalArgumentException::class.java) {
                Ssh().use { it.connect(Host("invalid.invalid", 22, "test", bad), "", null) }
            }
        }
    }

    @Test
    fun responseLimitCountsBytesAcrossWritesAndNeverAcceptsTruncation() {
        val out = BridgeOutput(2)
        out.write('{'.code)
        out.write(byteArrayOf(0, '}'.code.toByte()), 1, 1)
        assertEquals(0, out.result(0).length())
        assertThrows(IOException::class.java) { out.write(32) }
        assertThrows(IOException::class.java) { out.result(0) }
        assertThrows(IOException::class.java) { BridgeOutput(2).write(ByteArray(3)) }
    }

    @Test
    fun rejectsMalformedUtf8InsteadOfReplacingData() {
        val out = BridgeOutput()
        out.write("{\"x\":\"".toByteArray())
        out.write(0xff)
        out.write("\"}".toByteArray())
        assertThrows(IOException::class.java) { out.result(0) }
    }

    @Test
    fun requiresSuccessfulExitAndOneSuccessfulObject() {
        fun result(text: String, status: Int = 0) =
            BridgeOutput().apply { write(text.toByteArray()) }.result(status)
        assertEquals("č", result("{\"value\":\"č\"}\n").getString("value"))
        for (status in listOf(-1, 1)) {
            assertThrows(IOException::class.java) { result("{}", status) }
        }
        for (bad in
            listOf("", "[]", "{}{}", "{} garbage", "{\"ok\":false}", "{\"error\":\"failed\"}")) {
            assertThrows(IOException::class.java) { result(bad) }
        }
    }

    @Test
    fun closingTwiceLeavesNoUsableSession() {
        val ssh = Ssh()
        ssh.close()
        ssh.close()
        assertThrows(IOException::class.java) { ssh.request(JSONObject()) }
    }
}
