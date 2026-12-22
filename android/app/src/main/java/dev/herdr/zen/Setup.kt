package dev.herdr.zen

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp

@Composable
fun Setup(install: Boolean, onInstall: (Boolean) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    TextButton(onClick = { expanded = !expanded }) {
        Text(if (expanded) "Hide SSH setup" else "Set up SSH on your computer")
    }
    if (expanded) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("1. Enable SSH", style = MaterialTheme.typography.titleSmall)
            Text(
                "Use a trusted computer running Herdr and Python 3.10+ on your LAN or private VPN. " +
                    "If SSH is off, these commands install and start the server on Ubuntu or Debian."
            )
            SetupCommand(
                "sudo apt install openssh-server && sudo systemctl enable --now ssh",
                "Copy SSH setup",
            )
            Text("On macOS, turn on Remote Login in System Settings → General → Sharing.")
            Text("2. Verify the computer", style = MaterialTheme.typography.titleSmall)
            Text(
                "Run this locally on that computer. Enter the full SHA256:… value below. Never trust a fingerprint from an unverified connection."
            )
            SetupCommand(
                "ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub -E sha256",
                "Copy fingerprint command",
            )
            Text("3. Connect as your Herdr user", style = MaterialTheme.typography.titleSmall)
            Text(
                "Enter the computer’s IP or hostname and SSH port (usually 22). Use your password or a dedicated SSH key. For first use, select the bridge install below."
            )
        }
    }
    Row(
        Modifier.fillMaxWidth()
            .heightIn(min = 48.dp)
            .toggleable(install, role = Role.Checkbox, onValueChange = onInstall),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Checkbox(install, onCheckedChange = null, modifier = Modifier.padding(12.dp))
        Text("Install or update the Zen bridge on connect")
    }
    if (install) {
        Text(
            "After SSH verification and login, Zen replaces its Python files in ~/.local/share/herdr-zen. It won’t change Herdr Desktop or SSH settings.",
            style = MaterialTheme.typography.bodySmall,
        )
    }
}

@Composable
private fun SetupCommand(command: String, label: String) {
    val clipboard = LocalClipboardManager.current
    var copied by remember { mutableStateOf(false) }
    Surface(
        shape = MaterialTheme.shapes.small,
        color = MaterialTheme.colorScheme.surfaceContainerHighest,
    ) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp).padding(top = 12.dp)) {
            Text(
                command,
                fontFamily = FontFamily.Monospace,
                style = MaterialTheme.typography.bodySmall,
            )
            TextButton(
                onClick = {
                    clipboard.setText(AnnotatedString(command))
                    copied = true
                }
            ) {
                Text(if (copied) "Copied" else label)
            }
        }
    }
    LaunchedEffect(copied) {
        if (copied) {
            kotlinx.coroutines.delay(2000)
            copied = false
        }
    }
}
