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
import androidx.compose.ui.graphics.asImageBitmap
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
private fun WorkingSpinner() {
    CircularProgressIndicator(
        modifier = Modifier.size(17.dp),
        strokeWidth = 2.dp,
        color = colors.primary,
    )
}

@Composable
private fun ProjectItem(vm: Workspace, machine: String, p: Project, level: Int) {
    val selected = machine == vm.target.machine && p.id == vm.target.project
    val t = vm.preferred(machine, p)
    val icon =
        when (t?.state) {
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
            if (p.terminals.any { it.state == "working" }) WorkingSpinner()
            else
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
fun Projects(vm: Workspace, phone: Boolean = false) {
    val total = vm.machines.values.sumOf { it.size }
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().padding(6.dp), verticalAlignment = Alignment.CenterVertically) {
            Title(
                "Projects",
                if (this@BoxWithConstraints.maxWidth >= 300.dp)
                    "${vm.machines.size} ${if(vm.machines.size==1)"machine" else "machines"} · $total projects"
                else "",
            )
            if (phone) PhoneMenu(vm, Page.Projects)
            else if (this@BoxWithConstraints.maxWidth >= 300.dp)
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
            if (vm.terminal?.state == "working") {
                WorkingSpinner()
                Spacer(Modifier.width(9.dp))
            }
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
                            Text(p.sessionName(t), maxLines = 2, overflow = TextOverflow.Ellipsis)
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

internal fun chatScroll(
    opening: Boolean,
    earlier: Boolean,
    previous: Int,
    count: Int,
    header: Boolean,
    following: Boolean,
): Int? =
    when {
        count == 0 -> null
        !opening && earlier -> (count - previous).coerceAtLeast(0)
        opening || previous == 0 || following -> count + if (header) 1 else 0
        else -> null
    }

@Composable
private fun ColumnScope.ProjectTerminal(vm: Workspace, ssh: Ssh) {
    val project = vm.project ?: return
    val choices = project.terminals.filterNot { it.chat }
    var picked by remember(vm.target) { mutableStateOf<String?>(null) }
    val selected = choices.find { it.address == picked }
    if (selected != null) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = { picked = null }) { Text("Change terminal") }
            Text(project.sessionName(selected), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        LiveTerminal(
            ssh,
            vm.target.copy(terminal = selected.address),
            vm.paper,
            Modifier.weight(1f).fillMaxWidth(),
        )
    } else {
        Column(
            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(20.dp)
        ) {
            Text("Project terminals", style = MaterialTheme.typography.titleLarge)
            Text(
                "This chat runs in the background. Choose an interactive terminal in this project. Switch back to Chat to continue the conversation.",
                Modifier.padding(vertical = 12.dp),
            )
            for (t in choices.sortedBy { it.isAgent }) {
                OutlinedButton(onClick = { picked = t.address }) { Text(project.sessionName(t)) }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Manage(vm, vm.target.machine)
                Text("Manage projects → " + project.name + " → New terminal tab")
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
        if (vm.terminal?.chat == true) ProjectTerminal(vm, ssh)
        else LiveTerminal(ssh, vm.target, vm.paper, Modifier.weight(1f).fillMaxWidth())
        return
    }
    val screen = vm.data.screen
    val messages = vm.data.messages
    val state = remember(vm.target, page) { LazyListState() }
    val active = vm.page == Page.Chat && !terminal
    val header = vm.data.cursor.isNotEmpty()
    var previousSize by remember(vm.target, active, vm.data.session) { mutableIntStateOf(0) }
    LaunchedEffect(active, vm.target, vm.data.session, messages, vm.readingEarlier, header) {
        if (!active) return@LaunchedEffect
        val following =
            (state.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: -1) >= previousSize
        chatScroll(
                previousSize == 0,
                vm.readingEarlier,
                previousSize,
                messages.size,
                header,
                following,
            )
            ?.let { state.scrollToItem(it) }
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
                            var expanded by remember(vm.target) { mutableStateOf(false) }
                            Row(
                                Modifier.clickable { expanded = !expanded }.heightIn(min = 44.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                if ("running" in m.states && vm.terminal?.state == "working")
                                    WorkingSpinner()
                                else
                                    Icon(
                                        Icons.Outlined.Terminal,
                                        null,
                                        Modifier.size(17.dp),
                                        tint = colors.onSurfaceVariant,
                                    )

                                Text(
                                    m.summary,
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
                                        m.calls
                                            .mapIndexed { i, name ->
                                                listOfNotNull(
                                                        name,
                                                        m.states.getOrNull(i)?.takeUnless {
                                                            it == "unknown"
                                                        },
                                                    )
                                                    .joinToString(" · ")
                                            }
                                            .joinToString("\n"),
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
                if (messages.isNotEmpty()) item { Spacer(Modifier.height(1.dp)) }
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
        else if (vm.demo) Composer(vm, page, "Message $agent")
        else AgentActions(vm, "Message $agent")
    }
}

@Composable
internal fun Composer(
    vm: Workspace,
    source: Page,
    placeholder: String,
    attach: (@Composable () -> Unit)? = null,
) {
    val key = vm.target to source
    val draft = vm.drafts[key].orEmpty()
    val task = source == Page.Todo

    val id = vm.target to vm.data.session
    val files = if (task) emptyList() else vm.attachments[id].orEmpty()
    if (files.isNotEmpty())
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            files.forEachIndexed { index, pending ->
                val file = pending.file
                InputChip(
                    selected = false,
                    enabled = !vm.busy,
                    onClick = { vm.attachments[id] = files.filterIndexed { i, _ -> i != index } },
                    label = {
                        Text(
                            file.name,
                            Modifier.widthIn(max = 144.dp),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    },
                    avatar = {
                        file.preview?.let { Image(it.asImageBitmap(), null, Modifier.size(24.dp)) }
                            ?: Icon(Icons.Outlined.AttachFile, null)
                    },
                    trailingIcon = { Icon(Icons.Outlined.Close, "Remove " + file.name) },
                )
            }
        }
    val enabled =
        (draft.isNotBlank() || files.isNotEmpty()) &&
            !vm.busy &&
            vm.terminal != null &&
            (vm.demo || (if (task) vm.data.revision.isNotBlank() else vm.data.session.isNotBlank()))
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
        leadingIcon = attach,
        trailingIcon = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (
                    !task && vm.terminal?.canStop(if (vm.demo) "demo" else vm.data.session) == true
                ) {
                    IconButton(enabled = !vm.busy, onClick = { vm.change("stop") }) {
                        Icon(Icons.Outlined.StopCircle, "Stop agent", tint = colors.primary)
                    }
                }
                IconButton(
                    enabled = enabled,
                    onClick = { vm.change(if (task) "add" else "send", draft, source = source) },
                ) {
                    Icon(
                        if (task) Icons.Outlined.Add else Icons.Outlined.ArrowUpward,
                        if (task) "Add task" else "Send",
                    )
                }
            }
        },
    )
}

@Composable
fun ColumnScope.Inspector(vm: Workspace, page: Page, phone: Boolean = false, close: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
        Title(page.name, vm.project?.name.orEmpty())
        if (phone) PhoneMenu(vm, page)
        Tool("Close", Icons.Outlined.Close, action = close)
    }
    Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
        when (page) {
            Page.Todo -> {
                key(vm.target) { TaskList(vm, Modifier.weight(1f)) }
                Composer(vm, Page.Todo, "New task")
            }
            Page.Status -> StatusPage(vm) { if (phone) vm.page = it else vm.panel = it }
            else ->
                key(vm.target, page) { FileBrowser(vm, page, Modifier.weight(1f).fillMaxWidth()) }
        }
    }
}
