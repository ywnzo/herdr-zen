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
private fun TreeHeading(
    vm: Workspace,
    machine: String,
    path: String,
    title: String,
    count: Int,
    level: Int,
) {
    val device = path.isEmpty()
    val key = machine to path
    val closed = vm.folded[key] == true
    val tint = if (device) colors.primary else colors.onSurfaceVariant
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier.weight(1f)
                .clickable(role = androidx.compose.ui.semantics.Role.Button) {
                    vm.folded[key] = !closed
                }
                .heightIn(min = 48.dp)
                .padding(start = (10 + level.coerceAtMost(3) * 10).dp, end = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(
                if (device) Icons.Outlined.Dns else Icons.Outlined.Folder,
                null,
                Modifier.size(19.dp),
                tint = tint,
            )
            Text(
                title,
                Modifier.weight(1f).padding(horizontal = 9.dp),
                fontSize = 14.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                color = tint,
            )
            Text(count.toString(), fontSize = 12.sp, color = colors.onSurfaceVariant)

            Icon(
                if (closed) Icons.AutoMirrored.Outlined.KeyboardArrowRight
                else Icons.Outlined.KeyboardArrowDown,
                if (closed) "Expand" else "Collapse",
                Modifier.size(17.dp),
                tint = tint,
            )
        }
        if (device && !vm.demo) Manage(vm, machine)
    }
}

@Composable
private fun ProjectItem(vm: Workspace, machine: String, p: Project, level: Int) {
    val selected = machine == vm.target.machine && p.id == vm.target.project
    val t = vm.preferred(machine, p)
    val icon =
        when (t?.state) {
            "working" -> Icons.Outlined.AllInclusive
            "ready",
            "done" -> Icons.Outlined.Adjust
            "blocked" -> Icons.Outlined.ErrorOutline
            else -> Icons.Outlined.RadioButtonUnchecked
        }
    Row(
        Modifier.fillMaxWidth()
            .clip(RoundedCornerShape(13.dp))
            .then(if (selected) Modifier.background(colors.secondaryContainer) else Modifier)
            .clickable(enabled = t != null) { if (t != null) vm.select(machine, p, t) }
            .heightIn(min = 54.dp)
            .padding(
                start = (12 + level.coerceAtMost(3) * 10).dp,
                end = 10.dp,
                top = 6.dp,
                bottom = 6.dp,
            ),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(22.dp), contentAlignment = Alignment.Center) {
            Icon(
                icon,
                null,
                Modifier.size(if (t?.state in listOf("idle", "live")) 10.dp else 19.dp),
                tint =
                    if (t?.state == "done" || t?.state == "ready") colors.secondary
                    else colors.primary,
            )
        }
        Column(Modifier.weight(1f).padding(start = 12.dp, end = 4.dp)) {
            Text(
                p.name,
                fontSize = 15.sp,
                lineHeight = 20.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                t?.caption ?: "No terminal",
                fontSize = 12.sp,
                lineHeight = 17.sp,
                color = colors.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (t != null && (t.updated > 0 || t.state == "working")) {
            val m = ((System.currentTimeMillis() - t.updated) / 60000).coerceAtLeast(0)
            Text(
                when {
                    t.state == "working" || m < 1 -> "Now"
                    m < 60 -> "${m}m"
                    m < 1440 -> "${m/60}h"
                    else -> "${m/1440}d"
                },
                color = colors.onSurfaceVariant,
                fontSize = 11.sp,
            )
        }
    }
}

@Composable
fun Projects(vm: Workspace) {
    val total = vm.machines.values.sumOf { it.size }
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().padding(6.dp), verticalAlignment = Alignment.CenterVertically) {
            Title(
                "Projects",
                if (this@BoxWithConstraints.maxWidth >= 300.dp)
                    "${vm.machines.size} ${if(vm.machines.size==1)"machine" else "machines"} · $total projects"
                else "",
            )
            if (this@BoxWithConstraints.maxWidth >= 300.dp)
                Tool(
                    "Switch theme",
                    if (vm.paper) Icons.Outlined.DarkMode else Icons.Outlined.LightMode,
                ) {
                    vm.theme()
                }
            Tool("Connect machine", Icons.Outlined.Add) { vm.connecting = true }
        }
    }
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
    ) {
        vm.machines.toSortedMap().entries.forEachIndexed { index, (machine, projects) ->
            val closed =
                vm.folded
                    .filter { it.key.first == machine && it.value }
                    .keys
                    .map { it.second }
                    .toSet()
            item {
                if (index > 0)
                    HorizontalDivider(
                        Modifier.padding(horizontal = 10.dp, vertical = 10.dp),
                        color = colors.outlineVariant,
                    )
                TreeHeading(
                    vm,
                    machine,
                    "",
                    if (vm.demo) "$machine · Demo"
                    else machine.substringAfter("@").removeSuffix(":22"),
                    projects.size,
                    0,
                )
            }
            if ("" !in closed)
                items(treeRows(projects, closed)) { row ->
                    if (row.project == null)
                        TreeHeading(vm, machine, row.path, row.title, row.count, row.level)
                    else ProjectItem(vm, machine, row.project, row.level)
                }
        }
    }
}

@Composable
fun TerminalPicker(vm: Workspace, modifier: Modifier) {
    var open by remember(vm.target) { mutableStateOf(false) }
    val more = (vm.project?.terminals?.size ?: 0) > 1
    Box(modifier) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(
                enabled = more,
                onClickLabel = "Select conversation",
            ) {
                open = true
            },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Title(vm.project?.name ?: "Select a project", vm.terminal?.caption.orEmpty())
            if (more)
                Icon(
                    Icons.Outlined.KeyboardArrowDown,
                    "Switch session",
                    Modifier.size(18.dp),
                    tint = colors.onSurfaceVariant,
                )
        }
        DropdownMenu(open, { open = false }) {
            vm.project?.let { p ->
                p.terminals.forEach { t ->
                    DropdownMenuItem(
                        text = {
                            Text(
                                "${t.display} · ${t.name} · ${t.address}",
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                        },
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
    val agent = vm.terminal?.display ?: "Terminal"
    val terminal = page == Page.Terminal
    val ssh = vm.connection(vm.target)
    if (vm.terminal == null) {
        Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
            Text("Select a project with a live session", color = colors.onSurfaceVariant)
        }
        return
    }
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
                if (vm.data.cursor.isNotEmpty())
                    item {
                        TextButton(enabled = !vm.busy, onClick = { vm.earlier() }) {
                            Text("Load earlier messages")
                        }
                    }
                items(messages) { m ->
                    when (m.kind) {
                        "tools" -> {
                            var expanded by remember(m) { mutableStateOf(false) }
                            Row(
                                Modifier.clickable { expanded = !expanded }.heightIn(min = 44.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Icon(
                                    Icons.Outlined.Terminal,
                                    null,
                                    Modifier.size(17.dp),
                                    tint = colors.onSurfaceVariant,
                                )
                                val count = m.text.lines().size
                                Text(
                                    if (count == 1) "1 tool called" else "$count tools called",
                                    Modifier.padding(horizontal = 8.dp),
                                    fontSize = 13.sp,
                                    color = colors.onSurfaceVariant,
                                )
                                Icon(
                                    if (expanded) Icons.Outlined.KeyboardArrowDown
                                    else Icons.AutoMirrored.Outlined.KeyboardArrowRight,
                                    if (expanded) "Collapse" else "Expand",
                                    Modifier.size(16.dp),
                                    tint = colors.onSurfaceVariant,
                                )
                            }
                            if (expanded)
                                SelectionContainer {
                                    Text(
                                        m.text,
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 13.sp,
                                    )
                                }
                        }
                        "user" ->
                            Box(
                                Modifier.fillMaxWidth().padding(start = 32.dp),
                                contentAlignment = Alignment.CenterEnd,
                            ) {
                                SelectionContainer {
                                    RichChat(
                                        m.text,
                                        Modifier.background(
                                                colors.surfaceVariant,
                                                RoundedCornerShape(18.dp, 18.dp, 4.dp, 18.dp),
                                            )
                                            .padding(horizontal = 16.dp, vertical = 12.dp),
                                    )
                                }
                            }
                        else -> SelectionContainer { RichChat(m.text) }
                    }
                }
                if (!vm.demo && messages.isEmpty())
                    item {
                        Column(
                            Modifier.fillMaxWidth().padding(vertical = 28.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            val ready = vm.data.revision.isNotBlank() || vm.error != null
                            Text(
                                when {
                                    !ready -> "Loading conversation…"
                                    vm.data.session.isNotBlank() -> "No messages yet"
                                    else -> "Chat history unavailable"
                                },
                                color = colors.onSurfaceVariant,
                            )
                            if (ready)
                                TextButton(onClick = { vm.page = Page.Terminal }) {
                                    Text("Open terminal")
                                }
                        }
                    }
            }
        if (vm.readingEarlier)
            TextButton(
                onClick = {
                    vm.readingEarlier = false
                    vm.refresh()
                }
            ) {
                Text("Return to live conversation")
            }
        else Composer(vm, page, "Message $agent")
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
        colors =
            OutlinedTextFieldDefaults.colors(
                unfocusedBorderColor = androidx.compose.ui.graphics.Color.Transparent,
                unfocusedContainerColor = colors.surfaceContainer,
                focusedContainerColor = colors.surfaceContainer,
            ),
        leadingIcon =
            if (vm.demo || task) null
            else {
                { key(vm.target) { AgentActions(vm) } }
            },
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
                    if (task) Icons.Outlined.Add else Icons.Outlined.ArrowUpward,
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
