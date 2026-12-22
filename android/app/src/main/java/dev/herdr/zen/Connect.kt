package dev.herdr.zen

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.*
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.*
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.*

@Composable
fun Connect(vm: Workspace) {
    var address by remember { mutableStateOf("") }
    var user by remember { mutableStateOf("") }
    var port by remember { mutableStateOf("22") }
    var pin by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var uri by remember { mutableStateOf<Uri?>(null) }
    val keyPicker =
        rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri = it }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var save by remember { mutableStateOf(true) }
    var reading by remember { mutableStateOf(false) }
    var secure by remember { mutableStateOf(false) }
    var cache by remember { mutableStateOf(false) }
    var install by remember { mutableStateOf(false) }
    var offline by remember { mutableStateOf<List<Pair<String, List<Message>>>?>(null) }
    offline?.let { Offline(it) { offline = null } }
    fun unlock(h: Host, history: Boolean) {
        scope.launch {
            reading = true
            val vault = Vault(context, h)
            try {
                val login = vault.unlock(context)
                if (history) {
                    try {
                        offline =
                            withContext(Dispatchers.IO) {
                                vault.history(requireNotNull(login.archive))
                            }
                    } finally {
                        login.clear()
                    }
                } else vm.connect(login, true, install = install)
            } catch (_: Exception) {
                vm.error =
                    "Could not unlock. Check enrolled biometrics or forget and save the profile again."
            } finally {
                reading = false
            }
        }
    }
    val busy = vm.busy || reading
    val dismiss = {
        if (!busy) {
            vm.connecting = false
            vm.error = null
        }
    }
    AlertDialog(
        onDismissRequest = dismiss,
        properties = DialogProperties(securePolicy = SecureFlagPolicy.SecureOn),
        title = { Text("Connect via SSH") },
        text = {
            Column(
                Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (!busy) Setup(install) { install = it } else Text("Connecting securely…")
                vm.hosts.values
                    .sortedBy { it.id }
                    .forEach { h ->
                        Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                            TextButton(
                                enabled = !busy,
                                modifier = Modifier.weight(1f),
                                onClick = {
                                    address = h.address
                                    port = h.port.toString()
                                    user = h.user
                                    pin = h.fingerprint
                                    password = ""
                                    uri = null
                                },
                            ) {
                                Text(h.id)
                            }
                            TextButton(enabled = !busy, onClick = { vm.forget(h) }) {
                                Text("Forget")
                            }
                        }
                        val vault = remember(h) { Vault(context, h) }
                        if (vault.exists)
                            Row {
                                TextButton(enabled = !busy, onClick = { unlock(h, false) }) {
                                    Text("Unlock & connect")
                                }
                                if (vault.cached)
                                    TextButton(enabled = !busy, onClick = { unlock(h, true) }) {
                                        Text("Offline")
                                    }
                            }
                    }
                OutlinedTextField(
                    address,
                    { address = it },
                    Modifier.fillMaxWidth(),
                    label = { Text("Host or IP") },
                    singleLine = true,
                    enabled = !busy,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    OutlinedTextField(
                        user,
                        { user = it },
                        Modifier.weight(1f),
                        label = { Text("User") },
                        singleLine = true,
                        enabled = !busy,
                    )
                    OutlinedTextField(
                        port,
                        { port = it },
                        Modifier.width(90.dp),
                        label = { Text("Port") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        singleLine = true,
                        enabled = !busy,
                    )
                }
                OutlinedTextField(
                    pin,
                    { pin = it },
                    Modifier.fillMaxWidth(),
                    label = { Text("SHA256:… host fingerprint") },
                    enabled = !busy,
                    singleLine = true,
                )
                TextButton(
                    enabled = !busy,
                    onClick = { if (uri == null) keyPicker.launch(arrayOf("*/*")) else uri = null },
                ) {
                    Text(if (uri == null) "Choose SSH private key" else "Remove selected key")
                }
                OutlinedTextField(
                    password,
                    { password = it },
                    Modifier.fillMaxWidth(),
                    label = {
                        Text(if (uri == null) "SSH password" else "Key passphrase (optional)")
                    },
                    enabled = !busy,
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    singleLine = true,
                )
                Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                    Checkbox(save, if (busy) null else { checked -> save = checked })
                    Text("Remember host, user and fingerprint")
                }
                if (save) {
                    Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                        Checkbox(secure, if (busy) null else { checked -> secure = checked })
                        Text("Save login with biometrics")
                    }
                    if (secure) {
                        Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                            Checkbox(cache, if (busy) null else { checked -> cache = checked })
                            Text("Keep 8 recent chats offline")
                        }
                        Text(
                            "Replaces any saved login and offline history for this host. Forget removes both."
                        )
                    }
                }
                vm.error?.let { Text(it, color = colors.error) }
            }
        },
        dismissButton = { TextButton(enabled = !busy, onClick = dismiss) { Text("Cancel") } },
        confirmButton = {
            TextButton(
                enabled =
                    !busy &&
                        address.isNotBlank() &&
                        user.isNotBlank() &&
                        port.toIntOrNull() in 1..65535 &&
                        pin.isNotBlank() &&
                        (uri != null || password.isNotEmpty()),
                onClick = {
                    scope.launch {
                        reading = true
                        try {
                            val key =
                                uri?.let { source ->
                                    withContext(Dispatchers.IO) {
                                        val output = ByteArrayOutputStream()
                                        requireNotNull(
                                                context.contentResolver.openInputStream(source)
                                            )
                                            .use { input ->
                                                val part = ByteArray(4096)
                                                while (true) {
                                                    val count = input.read(part)
                                                    if (count < 0) break
                                                    require(output.size() + count <= 65536)
                                                    output.write(part, 0, count)
                                                }
                                                part.fill(0)
                                            }
                                        output.toByteArray()
                                    }
                                }
                            val host =
                                Host(
                                    address.trim(),
                                    port.toInt(),
                                    user.trim(),
                                    pin.trim().trimEnd('='),
                                )
                            val login =
                                Login(
                                    host,
                                    password,
                                    key,
                                    if (save && secure && cache) archiveKey() else null,
                                )
                            val blob =
                                try {
                                    if (save && secure) Vault(context, host).protect(context, login)
                                    else null
                                } catch (_: Exception) {
                                    login.clear()
                                    vm.error =
                                        "Could not protect this login. Enroll a strong biometric or turn off Save login."
                                    return@launch
                                }
                            vm.connect(login, save, blob, install)
                            password = ""
                        } catch (_: Exception) {
                            vm.error = "Cannot open this key. Choose a file under 64 KiB."
                        } finally {
                            reading = false
                        }
                    }
                },
            ) {
                Text(if (busy) "Connecting…" else "Connect")
            }
        },
    )
}
