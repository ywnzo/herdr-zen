package dev.herdr.zen

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.*

internal val swipePages = listOf(Page.Projects, Page.Chat, Page.Todo, Page.Status)

@Composable
fun PhoneMenu(vm: Workspace, current: Page) {
    var open by remember { mutableStateOf(false) }
    Box {
        Tool("Navigate · swipe between pages", Icons.Outlined.MoreVert) { open = true }
        DropdownMenu(open, { open = false }) {
            for (p in swipePages + listOf(Page.Files, Page.Changes)) {
                if (p == Page.Files) HorizontalDivider()
                DropdownMenuItem(
                    text = { Text(p.name) },
                    leadingIcon = { Icon(p.symbol(), null) },
                    enabled = p != current,
                    onClick = {
                        open = false
                        vm.page = p
                    },
                )
            }
        }
    }
}

internal data class QuotaReading(val label: String, val remaining: Int)

internal fun quotaReading(raw: String): QuotaReading? {
    val label = raw.substringBeforeLast(" · ")
    val percent =
        raw.substringAfterLast(" · ", "").removeSuffix("% left").toIntOrNull() ?: return null
    return if (raw.endsWith("% left") && percent in 0..100 && label.isNotBlank())
        QuotaReading(label, percent)
    else null
}

@Composable
private fun Section(name: String) {
    HorizontalDivider(Modifier.padding(top = 16.dp, bottom = 15.dp), color = colors.outlineVariant)
    Text(
        name,
        Modifier.semantics { heading() }.padding(bottom = 6.dp),
        fontFamily = FontFamily.Serif,
        fontSize = 20.sp,
    )
}

@Composable
private fun Detail(
    icon: ImageVector,
    label: String,
    value: String = "",
    action: (() -> Unit)? = null,
) {
    Row(
        Modifier.fillMaxWidth()
            .then(
                if (action == null) Modifier
                else Modifier.clickable(role = Role.Button, onClick = action)
            )
            .heightIn(min = 48.dp)
            .padding(vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, Modifier.size(19.dp), tint = colors.primary)
        Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
            Text(label, fontSize = 15.sp, lineHeight = 20.sp)
            if (value.isNotBlank())
                Text(value, color = colors.onSurfaceVariant, fontSize = 13.sp, lineHeight = 18.sp)
        }
        if (action != null)
            Icon(
                Icons.Outlined.ChevronRight,
                null,
                Modifier.size(18.dp),
                tint = colors.onSurfaceVariant,
            )
    }
}

@Composable
fun StatusPage(vm: Workspace, navigate: (Page) -> Unit) {
    val context = LocalContext.current
    val links = LocalUriHandler.current
    val version = remember {
        context.packageManager.getPackageInfo(context.packageName, 0).versionName
    }
    val connected = vm.connection(vm.target)?.connected == true
    val info = vm.data
    val open = info.tasks.count { !it.done }
    val projects = vm.machines[vm.target.machine].orEmpty()
    val working = projects.sumOf { it.terminals.count { t -> t.state == "working" } }
    var disconnect by remember { mutableStateOf(false) }
    Column(
        Modifier.fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 6.dp, vertical = 10.dp)
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        Modifier.size(8.dp)
                            .background(
                                if (connected) colors.secondary else colors.primary,
                                CircleShape,
                            )
                    )
                    Text(
                        when {
                            vm.demo -> "Demo · sample data"
                            connected -> "Connected via SSH"
                            else -> "Disconnected"
                        },
                        Modifier.padding(start = 8.dp),
                        fontSize = 13.sp,
                        color = if (connected) colors.secondary else colors.primary,
                    )
                }
                Text(
                    vm.target.machine,
                    Modifier.padding(vertical = 4.dp),
                    fontFamily = FontFamily.Serif,
                    fontSize = 23.sp,
                    lineHeight = 29.sp,
                )
                Text(
                    "${projects.size} projects · $working working",
                    fontSize = 13.sp,
                    color = colors.onSurfaceVariant,
                )
            }
            if (!vm.demo) Tool("Refresh projects", Icons.Outlined.Refresh) { vm.refresh(true) }
        }
        Section("Workspace")
        Detail(Icons.Outlined.Terminal, vm.terminal?.caption ?: "No active session", info.cwd)
        Detail(
            Page.Changes.symbol(),
            info.branch.ifBlank { "Changes" },
            when (info.changes.size) {
                0 -> if (info.revision.isBlank()) "No data" else "No changes"
                1 -> "1 changed file"
                else -> "${info.changes.size} changed files"
            },
        ) {
            navigate(Page.Changes)
        }
        Detail(
            Page.Todo.symbol(),
            "Field Notes",
            "$open open · ${info.tasks.size-open} completed",
        ) {
            navigate(Page.Todo)
        }
        if (info.usage.isNotEmpty()) {
            Section("Usage")
            info.usage.forEach { raw ->
                val q = quotaReading(raw)
                if (q == null) Text(raw)
                else {
                    Row(
                        Modifier.padding(vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(q.label, Modifier.weight(1f), fontSize = 14.sp)
                        Text(
                            "${q.remaining}% left",
                            fontSize = 13.sp,
                            color = colors.onSurfaceVariant,
                        )
                    }
                    LinearProgressIndicator(
                        progress = { q.remaining / 100f },
                        modifier = Modifier.fillMaxWidth().height(4.dp),
                        color = if (q.remaining <= 15) colors.primary else colors.secondary,
                        trackColor = colors.outlineVariant,
                        drawStopIndicator = {},
                    )
                    Spacer(Modifier.height(6.dp))
                }
            }
        }
        Section("Preferences")
        Detail(
            if (vm.paper) Icons.Outlined.DarkMode else Icons.Outlined.LightMode,
            if (vm.paper) "Use Kiln" else "Use Paper",
        ) {
            vm.theme()
        }
        if (!vm.demo) WatchButton(vm)
        Detail(Icons.Outlined.Dns, "Connect machine") { vm.connecting = true }
        Section("Updates")
        val updates: Updates = androidx.lifecycle.viewmodel.compose.viewModel()
        Detail(Icons.Outlined.SystemUpdate, "Herdr Zen $version", updates.status) {
            updates.refresh(true)
        }
        if (updates.ready != null)
            TextButton(enabled = !updates.busy, onClick = { updates.install() }) {
                Text("Install update")
            }
        Detail(
            Icons.Outlined.Download,
            "Automatic downloads",
            if (updates.automatic) "On · checks GitHub when opened" else "Off · check manually",
        ) {
            updates.toggle()
        }
        Detail(Icons.Outlined.OpenInNew, "Releases", "View on GitHub") {
            runCatching { links.openUri("https://github.com/ywnzo/herdr-zen/releases") }
                .onFailure { vm.error = "No browser available" }
        }
        if (!vm.demo)
            TextButton(enabled = !vm.busy, onClick = { disconnect = true }) {
                Text("Disconnect all", color = colors.error)
            }
    }
    if (disconnect)
        AlertDialog(
            onDismissRequest = { disconnect = false },
            title = { Text("Disconnect all machines?") },
            text = { Text("Unsent drafts will be cleared. Desktop sessions will keep running.") },
            confirmButton = {
                TextButton(
                    enabled = !vm.busy,
                    onClick = {
                        disconnect = false
                        vm.disconnect()
                    },
                ) {
                    Text("Disconnect all")
                }
            },
            dismissButton = { TextButton(onClick = { disconnect = false }) { Text("Cancel") } },
        )
}
