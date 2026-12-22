package dev.herdr.zen

import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.*
import androidx.compose.ui.unit.*

private fun LazyListState.itemAt(y: Float) =
    layoutInfo.visibleItemsInfo.firstOrNull { y >= it.offset && y < it.offset + it.size }

private fun LazyListState.destination(y: Float, source: Task): String? {
    val item = itemAt(y) ?: return null
    return when (val key = item.key) {
        is String -> key.takeIf { it.startsWith("into:") }
        is Int ->
            when {
                key == source.line -> null
                y < item.offset + item.size / 2f -> "before:$key"
                else -> "after:$key"
            }
        else -> null
    }
}

@Composable
fun TaskList(vm: Workspace, modifier: Modifier = Modifier): Unit =
    key(vm.target, vm.data.todoPath) {
        val tasks = vm.data.tasks
        val enabled = !vm.busy && (vm.demo || vm.data.revision.isNotBlank())
        val categories =
            remember(vm.data.categories) { (listOf("") + vm.data.categories).distinct() }
        var selected by remember { mutableStateOf<Task?>(null) }
        var deleting by remember { mutableStateOf(false) }
        var editingPath by remember { mutableStateOf<Boolean?>(null) }
        val expanded = remember { mutableStateMapOf<String, Boolean>() }
        val state = rememberLazyListState()
        var dragging by remember(vm.data.revision, enabled) { mutableStateOf<Task?>(null) }
        var pointer by remember { mutableFloatStateOf(0f) }
        val destination by
            remember(dragging, state) {
                derivedStateOf { dragging?.let { state.destination(pointer, it) } }
            }
        val edge = with(LocalDensity.current) { 48.dp.toPx() }
        LaunchedEffect(dragging) {
            if (dragging == null) return@LaunchedEffect
            while (true) {
                withFrameNanos {}
                val bottom = state.layoutInfo.viewportEndOffset
                val delta =
                    when {
                        pointer < edge -> pointer - edge
                        pointer > bottom - edge -> pointer - bottom + edge
                        else -> 0f
                    }
                if (delta != 0f) state.scrollBy(delta.coerceIn(-edge, edge) / 6f)
            }
        }
        val drag =
            Modifier.pointerInput(enabled, vm.data.revision, tasks) {
                if (!enabled || vm.demo) return@pointerInput
                detectDragGesturesAfterLongPress(
                    onDragStart = { start ->
                        pointer = start.y
                        val line = state.itemAt(pointer)?.key
                        dragging = tasks.find { it.line == line }
                    },
                    onDragEnd = {
                        dragging?.let { task ->
                            state.destination(pointer, task)?.let { vm.change("drop", it, task) }
                        }
                        dragging = null
                    },
                    onDragCancel = { dragging = null },
                ) { change, _ ->
                    if (dragging != null) {
                        change.consume()
                        pointer = change.position.y
                    }
                }
            }
        val accent = colors.primary
        LazyColumn(modifier.fillMaxWidth().then(drag), state = state) {
            item {
                Text(
                    "Field Notes",
                    Modifier.fillMaxWidth().padding(vertical = 18.dp),
                    fontFamily = FontFamily.Serif,
                    textAlign = TextAlign.Center,
                    fontSize = 23.sp,
                )
                if (!vm.demo)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        TextButton(
                            onClick = { editingPath = true },
                            enabled = !vm.busy,
                            modifier = Modifier.weight(1f),
                        ) {
                            Text(
                                vm.data.todoPath.ifEmpty { "TODO.md" },
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Icon(
                                Icons.Outlined.Edit,
                                "Change project TODO path",
                                Modifier.padding(start = 6.dp).size(18.dp),
                            )
                        }
                        TextButton(onClick = { editingPath = false }, enabled = enabled) {
                            Icon(Icons.Outlined.Add, null)
                            Text("Category")
                        }
                    }
            }
            val byCategory = tasks.groupBy { it.category }
            categories.forEach { category ->
                val members = byCategory[category].orEmpty()
                val key = "into:$category"
                item(key) {
                    Column(
                        Modifier.fillMaxWidth()
                            .background(
                                if (destination == key) colors.primaryContainer else colors.surface
                            )
                            .padding(12.dp)
                    ) {
                        Text(
                            category.ifEmpty { "Inbox" },
                            style = MaterialTheme.typography.titleMedium,
                        )
                        if (members.isEmpty())
                            Text(
                                if (tasks.isEmpty() && category.isEmpty()) "No tasks yet"
                                else "Drop tasks here",
                                color = colors.onSurfaceVariant,
                            )
                    }
                }
                listOf(false, true).forEach { done ->
                    val group = members.filter { it.done == done }
                    val folded = expanded[category] != true
                    if (done && group.isNotEmpty())
                        item {
                            TextButton(onClick = { expanded[category] = folded }) {
                                Text("Completed · ${group.size}")
                                Icon(
                                    if (folded) Icons.Outlined.KeyboardArrowDown
                                    else Icons.Outlined.KeyboardArrowUp,
                                    if (folded) "Expand" else "Collapse",
                                )
                            }
                        }
                    if (!done || !folded)
                        itemsIndexed(group, key = { _, task -> task.line }) { i, task ->
                            val before = destination == "before:${task.line}"
                            val after = destination == "after:${task.line}"
                            TaskRow(
                                vm,
                                enabled,
                                group,
                                i,
                                categories,
                                Modifier.background(
                                        if (dragging == task) colors.secondaryContainer
                                        else colors.surface
                                    )
                                    .drawBehind {
                                        if (before || after) {
                                            val y = if (before) 0f else size.height
                                            drawLine(
                                                accent,
                                                Offset(0f, y),
                                                Offset(size.width, y),
                                                3.dp.toPx(),
                                            )
                                        }
                                    },
                            ) { delete ->
                                deleting = delete
                                selected = task
                            }
                        }
                }
            }
        }
        editingPath?.let { path -> TodoSetting(vm, path) { editingPath = null } }
        selected?.let { task ->
            var text by remember(task) { mutableStateOf(task.text) }
            val revision = remember(task) { vm.data.revision }
            val stale = revision != vm.data.revision || task !in tasks
            val valid =
                text.isNotBlank() &&
                    text.length <= 280 &&
                    text.trim() != task.text &&
                    text.none { it == '\n' || it == '\r' || it == '\u0000' }
            AlertDialog(
                onDismissRequest = { selected = null },
                title = { Text(if (deleting) "Delete task?" else "Edit task") },
                text = {
                    Column(Modifier.verticalScroll(rememberScrollState())) {
                        if (deleting) Text(task.text)
                        else
                            OutlinedTextField(
                                text,
                                { text = it },
                                singleLine = true,
                                label = { Text("Task") },
                                supportingText = { Text("${text.length} / 280") },
                                isError = text.length > 280,
                            )
                        if (stale) Text("Tasks changed. Close and try again.", color = colors.error)
                    }
                },
                confirmButton = {
                    TextButton(
                        enabled = enabled && !stale && (deleting || valid),
                        onClick = {
                            selected = null
                            if (deleting) vm.change("delete", task = task)
                            else vm.change("edit", text = text.trim(), task = task)
                        },
                    ) {
                        Text(if (deleting) "Delete" else "Save")
                    }
                },
                dismissButton = { TextButton(onClick = { selected = null }) { Text("Cancel") } },
            )
        }
    }

@Composable
private fun TaskRow(
    vm: Workspace,
    enabled: Boolean,
    group: List<Task>,
    index: Int,
    categories: List<String>,
    modifier: Modifier,
    onSelect: (Boolean) -> Unit,
) {
    val task = group[index]
    var menu by remember(task, group) { mutableStateOf(false) }
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier.weight(1f)
                .toggleable(task.done, enabled, Role.Checkbox) { vm.change("toggle", task = task) }
                .heightIn(min = 48.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Checkbox(task.done, null, Modifier.padding(10.dp), enabled = enabled)
            Text(
                task.text,
                Modifier.padding(vertical = 8.dp),
                textDecoration = if (task.done) TextDecoration.LineThrough else null,
            )
        }
        if (!vm.demo)
            Icon(
                Icons.Outlined.DragIndicator,
                "Hold and drag to move",
                tint = colors.onSurfaceVariant,
            )
        Box {
            IconButton(enabled = enabled, onClick = { menu = true }) {
                Icon(Icons.Outlined.MoreVert, "Actions for ${task.text}")
            }
            DropdownMenu(menu && enabled, { menu = false }) {
                DropdownMenuItem(
                    text = { Text("Edit") },
                    onClick = {
                        menu = false
                        onSelect(false)
                    },
                )
                listOf(-1 to "Move up", 1 to "Move down").forEach { (delta, label) ->
                    val targetTask = group.getOrNull(index + delta)
                    DropdownMenuItem(
                        text = { Text(label) },
                        enabled = targetTask != null,
                        onClick = {
                            menu = false
                            if (targetTask != null)
                                vm.change("move", text = targetTask.line.toString(), task = task)
                        },
                    )
                }
                categories
                    .filter { it != task.category }
                    .forEach { name ->
                        DropdownMenuItem(
                            text = { Text("Move to " + name.ifEmpty { "Inbox" }) },
                            onClick = {
                                menu = false
                                vm.change("drop", "into:$name", task)
                            },
                        )
                    }
                DropdownMenuItem(
                    text = { Text("Delete", color = colors.error) },
                    onClick = {
                        menu = false
                        onSelect(true)
                    },
                )
            }
        }
    }
}

@Composable
private fun TodoSetting(vm: Workspace, path: Boolean, close: () -> Unit) {
    var text by remember {
        mutableStateOf(if (path) vm.data.todoPath.ifEmpty { "TODO.md" } else "")
    }
    val value = text.trim()
    val parts = value.split('/')
    val valid =
        value.none { it < ' ' } &&
            if (path)
                parts.last() == "TODO.md" &&
                    '\\' !in value &&
                    parts.none { it in listOf("", ".", "..") }
            else
                value.isNotEmpty() &&
                    value.length <= 48 &&
                    !value.contains(Regex("\\s#+$")) &&
                    !value.equals("Inbox", true) &&
                    vm.data.categories.none { it.equals(value, true) }
    AlertDialog(
        onDismissRequest = close,
        title = { Text(if (path) "Project task file" else "New category") },
        text = {
            OutlinedTextField(
                text,
                { text = it },
                singleLine = true,
                label = { Text(if (path) "Project-relative path" else "Category name") },
                supportingText = {
                    Text(
                        if (path) "Use TODO.md or an existing folder, e.g. notes/TODO.md"
                        else "Unique name · ${value.length} / 48"
                    )
                },
                isError = text.isNotEmpty() && !valid,
            )
        },
        confirmButton = {
            TextButton(
                enabled = valid && !vm.busy,
                onClick = {
                    close()
                    if (path) vm.todoPath(value) else vm.change("category", value)
                },
            ) {
                Text(if (path) "Save" else "Create")
            }
        },
        dismissButton = { TextButton(onClick = close) { Text("Cancel") } },
    )
}
