package dev.herdr.zen

import android.content.Context
import android.hardware.biometrics.BiometricPrompt
import android.os.CancellationSignal
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.*
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.*
import javax.crypto.spec.*
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.*
import org.json.*

private fun ByteArray.encode() = Base64.getEncoder().encodeToString(this)

private fun String.decode() = Base64.getDecoder().decode(this)

private const val GCM = "AES/GCM/NoPadding"

private fun crypt(cipher: Cipher, scope: String, bytes: ByteArray): ByteArray {
    cipher.updateAAD(scope.toByteArray())
    return cipher.doFinal(bytes)
}

internal fun seal(key: ByteArray, scope: String, bytes: ByteArray): ByteArray {
    val cipher = Cipher.getInstance(GCM)
    cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"))
    return cipher.iv + crypt(cipher, scope, bytes)
}

internal fun unseal(key: ByteArray, scope: String, bytes: ByteArray): ByteArray {
    val cipher = Cipher.getInstance(GCM)
    cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, bytes, 0, 12))
    return crypt(cipher, scope, bytes.copyOfRange(12, bytes.size))
}

class Login(
    val host: Host,
    val password: String,
    val key: ByteArray?,
    val archive: ByteArray? = null,
) {
    fun clear() {
        key?.fill(0)
        archive?.fill(0)
    }

    fun bytes() =
        JSONObject()
            .put("password", password)
            .put("key", key?.encode())
            .put("archive", archive?.encode())
            .toString()
            .toByteArray()
}

fun archiveKey() = ByteArray(32).also { SecureRandom().nextBytes(it) }

private suspend fun authorize(context: Context, host: Host, cipher: Cipher) =
    suspendCancellableCoroutine<Cipher> { cont ->
        val signal = CancellationSignal()
        cont.invokeOnCancellation { signal.cancel() }
        fun failed() {
            if (cont.isActive)
                cont.resumeWithException(
                    IllegalStateException("Unlock cancelled or biometrics unavailable")
                )
        }
        val prompt =
            BiometricPrompt.Builder(context)
                .setTitle("Herdr Zen · SSH")
                .setSubtitle(host.id)
                .setNegativeButton("Cancel", context.mainExecutor) { _, _ -> failed() }
                .build()
        prompt.authenticate(
            BiometricPrompt.CryptoObject(cipher),
            signal,
            context.mainExecutor,
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    failed()
                }

                override fun onAuthenticationSucceeded(
                    result: BiometricPrompt.AuthenticationResult
                ) {
                    if (cont.isActive && result.cryptoObject?.cipher === cipher) cont.resume(cipher)
                    else failed()
                }
            },
        )
    }

// Preserve existing Keystore names; only '/' was invalid for a preferences file.
internal fun vaultAlias(digest: String) = "zen." + digest.replace('/', '_')

internal fun loginAlias(alias: String, automatic: Boolean) = if (automatic) "$alias.auto" else alias

class Vault(context: Context, private val host: Host) {
    private val scope = profileJson(host).toString()
    private val alias =
        vaultAlias(MessageDigest.getInstance("SHA-256").digest(scope.toByteArray()).encode())
    private val prefs = context.getSharedPreferences(alias, 0)
    val exists
        get() = prefs.contains("login")

    val automatic
        get() = prefs.getBoolean("automatic", false)

    val cached
        get() = prefs.contains("index")

    private fun store() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    fun forget() {
        prefs.edit().clear().apply()
        for (auto in listOf(false, true)) runCatching {
            store().deleteEntry(loginAlias(alias, auto))
        }
    }

    private fun key(create: Boolean, auto: Boolean): SecretKey {
        val alias = loginAlias(this.alias, auto)
        (store().getKey(alias, null) as? SecretKey)?.let {
            return it
        }
        check(create)
        val generator = KeyGenerator.getInstance("AES", "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(
                    alias,
                    KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
                )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setUserAuthenticationRequired(!auto)
                .apply {
                    if (auto) setUnlockedDeviceRequired(true)
                    else setInvalidatedByBiometricEnrollment(true)
                }
                .build()
        )
        return generator.generateKey()
    }

    suspend fun protect(context: Context, login: Login, auto: Boolean = false): String {
        val cipher =
            withContext(Dispatchers.IO) {
                Cipher.getInstance(GCM).apply { init(Cipher.ENCRYPT_MODE, key(true, auto)) }
            }
        if (!auto) authorize(context, host, cipher)
        val bytes = login.bytes()
        try {
            return (cipher.iv + crypt(cipher, scope, bytes)).encode()
        } finally {
            bytes.fill(0)
        }
    }

    fun commit(blob: String, auto: Boolean) {
        prefs.edit().clear().putString("login", blob).putBoolean("automatic", auto).apply()
        runCatching { store().deleteEntry(loginAlias(alias, !auto)) }
    }

    suspend fun unlock(context: Context): Login {
        val auto = automatic
        val bytes = requireNotNull(prefs.getString("login", null)).decode()
        val cipher =
            withContext(Dispatchers.IO) {
                Cipher.getInstance(GCM).apply {
                    init(Cipher.DECRYPT_MODE, key(false, auto), GCMParameterSpec(128, bytes, 0, 12))
                }
            }
        if (!auto) authorize(context, host, cipher)
        val plain = crypt(cipher, scope, bytes.copyOfRange(12, bytes.size))
        try {
            val json = JSONObject(String(plain))
            return Login(
                host,
                json.getString("password"),
                json.optString("key").takeIf { it.isNotEmpty() }?.decode(),
                json.optString("archive").takeIf { it.isNotEmpty() }?.decode(),
            )
        } finally {
            plain.fill(0)
        }
    }

    private fun index() =
        prefs.getString("index", "").orEmpty().split(",").filter { it.isNotEmpty() }

    fun record(key: ByteArray, t: Target, data: Snapshot): () -> Unit {
        val id =
            MessageDigest.getInstance("SHA-256")
                .digest(t.request("read").put("session", data.session).toString().toByteArray())
                .encode()
        val rows = JSONArray()
        data.messages.takeLast(250).forEach {
            rows.put(JSONObject().put("kind", it.kind).put("text", it.text))
        }
        val bytes =
            JSONObject()
                .put("messages", rows)
                .put("label", t.project + " · " + t.terminal + " · " + java.util.Date())
                .toString()
                .toByteArray()
        val value = seal(key, id, bytes).encode()
        return {
            val ids = listOf(id) + (index() - id)
            val editor =
                prefs.edit().putString(id, value).putString("index", ids.take(8).joinToString(","))
            ids.drop(8).forEach { editor.remove(it) }
            editor.apply()
        }
    }

    fun history(key: ByteArray) =
        index().map { id ->
            val json =
                JSONObject(
                    String(unseal(key, id, requireNotNull(prefs.getString(id, null)).decode()))
                )
            json.getString("label") to snapshot(json).messages
        }
}

@Composable
fun Offline(entries: List<Pair<String, List<Message>>>, close: () -> Unit) {
    var selected by remember { mutableIntStateOf(0) }
    AlertDialog(
        properties = DialogProperties(securePolicy = SecureFlagPolicy.SecureOn),
        onDismissRequest = close,
        title = { Text("Offline history") },
        text = {
            LazyColumn(Modifier.fillMaxWidth()) {
                itemsIndexed(entries) { i, entry ->
                    TextButton(onClick = { selected = i }) { Text(entry.first) }
                }
                items(entries.getOrNull(selected)?.second.orEmpty()) { m ->
                    Text(m.kind, Modifier.padding(top = 16.dp), color = colors.primary)
                    RichChat(m.text)
                }
            }
        },
        confirmButton = { TextButton(onClick = close) { Text("Close") } },
    )
}
