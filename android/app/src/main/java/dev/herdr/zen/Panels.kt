package dev.herdr.zen

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.*
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.*
import androidx.compose.ui.text.style.*
import androidx.compose.ui.unit.*

@Composable
private fun Disclosure(name: String, closed: Boolean, level: Int, click: () -> Unit) {
    Row(
        Modifier.fillMaxWidth()
            .clickable(role = androidx.compose.ui.semantics.Role.Button, onClick = click)
            .heightIn(min = 48.dp)
            .padding(start = (level * 12 + 6).dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            if (closed) Icons.AutoMirrored.Outlined.KeyboardArrowRight
            else Icons.Outlined.KeyboardArrowDown,
            if (closed) "Expand $name" else "Collapse $name",
            Modifier.size(20.dp),
            tint = colors.onSurfaceVariant,
        )
        Text(
            name,
            Modifier.padding(horizontal = 4.dp),
            fontSize = 14.sp,
            color = colors.onSurfaceVariant,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
fun Projects(vm: Workspace) {
    Row(Modifier.fillMaxWidth().padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
        Title("Projects")
        Tool("Connect machine", Icons.Outlined.Add) { vm.connecting = true }
    }
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp),
    ) {
        if (vm.demo)
            item {
                Text(
                    "Demo · Connect via SSH",
                    Modifier.fillMaxWidth().clickable { vm.connecting = true }.padding(10.dp),
                    color = colors.primary,
                    fontSize = 14.sp,
                )
            }
        vm.machines.toSortedMap().forEach { (machine, projects) ->
            val key = machine to ""
            item {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.weight(1f)) {
                        Disclosure(machine, vm.folded[key] == true, 0) {
                            vm.folded[key] = vm.folded[key] != true
                        }
                    }
                    if (!vm.demo) Manage(vm, machine)
                }
            }
            if (vm.folded[key] != true)
                projects
                    .groupBy { it.folder }
                    .forEach { (path, group) ->
                        val folder = machine to path
                        if (path.isNotBlank())
                            item {
                                Disclosure(path, vm.folded[folder] == true, 1) {
                                    vm.folded[folder] = vm.folded[folder] != true
                                }
                            }
                        if (path.isBlank() || vm.folded[folder] != true)
                            items(group) { project ->
                                val selected =
                                    machine == vm.target.machine && project.id == vm.target.project
                                val t =
                                    if (selected) vm.terminal ?: project.terminals.firstOrNull()
                                    else project.terminals.firstOrNull()
                                Row(
                                    Modifier.fillMaxWidth()
                                        .clip(RoundedCornerShape(10.dp))
                                        .then(
                                            if (selected) Modifier.background(colors.surfaceVariant)
                                            else Modifier
                                        )
                                        .clickable(enabled = t != null) {
                                            if (t != null) vm.select(machine, project, t)
                                        }
                                        .heightIn(min = 58.dp)
                                        .padding(
                                            start = if (path.isBlank()) 20.dp else 32.dp,
                                            end = 8.dp,
                                        ),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Column(Modifier.weight(1f)) {
                                        Text(
                                            project.name,
                                            color =
                                                if (selected) colors.primary else colors.onSurface,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                        Text(
                                            t?.let {
                                                it.agent.ifBlank { it.name } + "  ·  " + it.state
                                            } ?: "No terminal",
                                            fontSize = 12.sp,
                                            color = colors.onSurfaceVariant,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                    if (t != null)
                                        Text(
                                            if (t.state == "working") "∞" else "•",
                                            fontSize = 20.sp,
                                            color =
                                                if (t.state == "idle") colors.onSurfaceVariant
                                                else colors.secondary,
                                        )
                                }
                            }
                    }
        }
    }
}

@Composable
fun TerminalPicker(vm: Workspace, modifier: Modifier) {
    var open by remember { mutableStateOf(false) }
    Box(modifier) {
        TextButton(onClick = { open = true }) {
            Text(
                vm.terminal?.let { "${it.name} · ${it.address}" } ?: "Select terminal",
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, false),
            )
            Icon(Icons.Outlined.KeyboardArrowDown, null)
        }
        DropdownMenu(open, { open = false }) {
            vm.project?.let { p ->
                p.terminals.forEach { t ->
                    DropdownMenuItem(
                        text = { Text("${t.name} · ${t.agent} · ${t.address}") },
                        onClick = {
                            open = false
                            vm.select(vm.target.machine, p, t)
                        },
                    )
                }
            }
        }
    }
}

@Composable
fun ColumnScope.Conversation(vm: Workspace, page: Page) {
    val agent = vm.terminal?.agent.orEmpty().ifBlank { "Terminal" }
    val terminal = page == Page.Terminal
    val ssh = vm.connection(vm.target)
    if (terminal && ssh != null) {
        LiveTerminal(ssh, vm.target, vm.paper, Modifier.weight(1f).fillMaxWidth())
        return
    }
    val screen = vm.data.screen
    val messages = vm.data.messages
    val state = remember(vm.target, page) { LazyListState() }
    var previousSize by remember(vm.target, page) { mutableIntStateOf(0) }
    LaunchedEffect(messages, vm.readingEarlier) {
        if (vm.readingEarlier) state.scrollToItem((messages.size - previousSize).coerceAtLeast(0))
        else if (
            previousSize == 0 ||
                (state.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0) >= previousSize - 1
        )
            state.scrollToItem(messages.size)
        previousSize = messages.size
    }
    Column(
        Modifier.weight(1f)
            .align(Alignment.CenterHorizontally)
            .widthIn(max = 760.dp)
            .fillMaxWidth()
            .padding(horizontal = 14.dp)
    ) {
        if (terminal) {
            val scroll = remember(vm.target) { ScrollState(0) }
            LaunchedEffect(screen) { scroll.scrollTo(scroll.maxValue) }
            SelectionContainer(
                Modifier.weight(1f)
                    .fillMaxWidth()
                    .verticalScroll(scroll)
                    .horizontalScroll(rememberScrollState())
            ) {
                Text(
                    screen.ifBlank { "Waiting for output…" },
                    fontFamily = FontFamily.Monospace,
                    fontSize = 13.sp,
                    lineHeight = 19.sp,
                )
            }
        } else
            LazyColumn(
                Modifier.weight(1f).fillMaxWidth(),
                state,
                contentPadding = PaddingValues(vertical = 14.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                item {
                    if (vm.data.cursor.isNotEmpty())
                        TextButton(enabled = !vm.busy, onClick = { vm.earlier() }) {
                            Text("Load earlier messages")
                        }
                }
                items(messages) { m ->
                    if (m.kind == "tools") {
                        var expanded by remember { mutableStateOf(false) }
                        Disclosure("${m.text.lines().size} tools called", !expanded, 0) {
                            expanded = !expanded
                        }
                        if (expanded)
                            Text(m.text, fontFamily = FontFamily.Monospace, fontSize = 13.sp)
                    } else
                        Column {
                            Text(
                                if (m.kind == "user") "You" else agent,
                                color = colors.primary,
                                fontWeight = FontWeight.Medium,
                                fontSize = 14.sp,
                            )
                            SelectionContainer { RichChat(m.text, Modifier.padding(top = 6.dp)) }
                        }
                }
                item {
                    if (!vm.demo && messages.isEmpty()) {
                        Text(
                            "Live terminal · ${vm.target.terminal}",
                            color = colors.primary,
                            fontSize = 13.sp,
                        )
                        SelectionContainer {
                            Text(
                                screen.trim().ifBlank { "Waiting for output…" },
                                Modifier.padding(top = 6.dp),
                                lineHeight = 23.sp,
                            )
                        }
                    }
                }
            }
        if (!vm.demo && page == Page.Chat && !vm.readingEarlier && vm.terminal != null)
            key(vm.target) { AgentActions(vm) }
        if (vm.readingEarlier)
            TextButton(
                onClick = {
                    vm.readingEarlier = false
                    vm.refresh()
                }
            ) {
                Text("Return to live conversation")
            }
        else
            Composer(
                vm,
                page,
                if (vm.demo) "Message $agent" else "Send to ${vm.target.terminal} + Enter",
            )
    }
}

@Composable
private fun Composer(vm: Workspace, source: Page, placeholder: String) {
    val key = vm.target to source
    val draft = vm.drafts[key].orEmpty()
    val task = source == Page.Todo
    var confirm by remember(key, vm.data.session) { mutableStateOf(false) }
    val enabled =
        draft.isNotBlank() &&
            !vm.busy &&
            vm.terminal != null &&
            (vm.demo || vm.data.revision.isNotBlank())
    OutlinedTextField(
        draft,
        { if (it.length <= (if (task) 280 else 8000)) vm.drafts[key] = it },
        Modifier.fillMaxWidth().padding(vertical = 10.dp),
        placeholder = { Text(placeholder, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        maxLines = 5,
        singleLine = task,
        shape = RoundedCornerShape(18.dp),
        colors = OutlinedTextFieldDefaults.colors(unfocusedBorderColor = colors.outlineVariant),
        trailingIcon = {
            IconButton(
                enabled = enabled,
                onClick = {
                    if (task || vm.demo)
                        vm.change(if (task) "add" else "send", draft, source = source)
                    else confirm = true
                },
            ) {
                Icon(
                    if (task) Icons.Outlined.Add else Icons.AutoMirrored.Outlined.Send,
                    if (task) "Add task" else "Send",
                )
            }
        },
    )
    if (confirm)
        AlertDialog(
            onDismissRequest = { confirm = false },
            title = { Text("Send and press Enter?") },
            text = {
                Text(
                    "${vm.target.machine} · ${vm.project?.name} · ${vm.target.terminal}\nThis may execute a shell command.\n\n$draft",
                    Modifier.verticalScroll(rememberScrollState()),
                )
            },
            confirmButton = {
                TextButton(
                    enabled = enabled,
                    onClick = {
                        confirm = false
                        vm.change("send", draft, source = source)
                    },
                ) {
                    Text("Send")
                }
            },
            dismissButton = { TextButton(onClick = { confirm = false }) { Text("Cancel") } },
        )
}

@Composable
fun ColumnScope.Inspector(vm: Workspace, page: Page, close: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
        Title(page.name, vm.project?.name.orEmpty())
        Tool("Close", Icons.Outlined.Close, action = close)
    }
    Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
        when (page) {
            Page.Todo -> {
                key(vm.target) { TaskList(vm, Modifier.weight(1f)) }
                Composer(vm, Page.Todo, "New task")
            }
            Page.Status ->
                Column(
                    Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    Text(
                        if (vm.demo) "Demo · sample data only" else "SSH · ${vm.target.machine}",
                        color = colors.secondary,
                    )
                    Text("${vm.terminal?.agent} · ${vm.terminal?.state} · ${vm.target.terminal}")
                    Text(vm.data.cwd, fontSize = 14.sp)
                    Text(
                        "${vm.data.branch.ifBlank{"No branch"}}  ·  ${vm.data.changes.size} changes"
                    )
                    Text("${vm.data.tasks.count{!it.done}} open tasks")
                    vm.data.usage.forEach { Text(it, color = colors.secondary) }
                    val context = androidx.compose.ui.platform.LocalContext.current
                    val version = remember {
                        context.packageManager.getPackageInfo(context.packageName, 0).versionName
                    }
                    val links = androidx.compose.ui.platform.LocalUriHandler.current
                    TextButton(
                        onClick = {
                            runCatching {
                                    links.openUri("https://github.com/ywnzo/herdr-zen/releases")
                                }
                                .onFailure { vm.error = "No browser available" }
                        }
                    ) {
                        Text("Releases · installed $version")
                    }
                    TextButton(onClick = { vm.theme() }) {
                        Text(if (vm.paper) "Use Kiln" else "Use Paper")
                    }
                    TextButton(onClick = { vm.connecting = true }) { Text("Connect machine") }
                    if (!vm.demo) {
                        WatchButton(vm)
                        TextButton(onClick = { vm.refresh(true) }) { Text("Refresh projects") }
                        TextButton(enabled = !vm.busy, onClick = { vm.disconnect() }) {
                            Text("Disconnect all")
                        }
                    }
                }
            else ->
                key(vm.target, page) { FileBrowser(vm, page, Modifier.weight(1f).fillMaxWidth()) }
        }
    }
}
