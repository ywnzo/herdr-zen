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
    var reading by remember { mutableStateOf(false) }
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
                Text(
                    "Install the Zen bridge on your computer first. Verify the SSH host key there. Credentials stay in memory."
                )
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
                            vm.connect(
                                Host(address.trim(), port.toInt(), user.trim(), pin.trim()),
                                password,
                                key,
                            )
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
