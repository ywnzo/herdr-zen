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
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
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
private fun FieldNotesHeader(tasks: List<Task>) {
    val accent = colors.primary
    val completed = tasks.count { it.done }
    Column(
        Modifier.fillMaxWidth().padding(top = 18.dp, bottom = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Canvas(Modifier.size(40.dp, 30.dp)) {
            val stroke = Stroke(width = 1.1.dp.toPx())
            for (r in 6..18 step 4) {
                val radius = r.dp.toPx()
                drawArc(
                    accent,
                    180f,
                    180f,
                    false,
                    topLeft = Offset(center.x - radius, 25.dp.toPx() - radius),
                    size = Size(radius * 2, radius * 2),
                    style = stroke,
                )
            }
        }
        Text(
            "Field Notes",
            Modifier.padding(top = 4.dp, bottom = 6.dp),
            fontFamily = FontFamily.Serif,
            fontSize = 30.sp,
            lineHeight = 36.sp,
            textAlign = TextAlign.Center,
        )
        Text(
            "${tasks.size - completed} open · $completed completed",
            style = MaterialTheme.typography.bodySmall,
            color = colors.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun TaskGroup(label: String, count: Int, open: Boolean, onToggle: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onToggle).heightIn(min = 48.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            label,
            Modifier.weight(1f, fill = false),
            color = colors.primary,
            style = MaterialTheme.typography.bodyMedium,
        )
        Text(
            count.toString(),
            color = colors.onSurfaceVariant,
            style = MaterialTheme.typography.bodySmall,
        )
        Icon(
            if (open) Icons.Outlined.KeyboardArrowDown else Icons.Outlined.KeyboardArrowRight,
            if (open) "Collapse" else "Expand",
            Modifier.size(16.dp),
            tint = colors.primary,
        )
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
        val collapsed = remember { mutableStateMapOf<String, Boolean>() }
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
                FieldNotesHeader(tasks)
                if (!vm.demo)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Row(
                            Modifier.weight(1f)
                                .clickable(enabled = !vm.busy) { editingPath = true }
                                .heightIn(min = 48.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                vm.data.todoPath.ifEmpty { "TODO.md" },
                                Modifier.weight(1f, fill = false),
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Icon(
                                Icons.Outlined.Edit,
                                "Change project TODO path",
                                Modifier.padding(start = 6.dp).size(16.dp),
                                tint = colors.onSurfaceVariant,
                            )
                        }
                        IconButton(onClick = { editingPath = false }, enabled = enabled) {
                            Icon(
                                Icons.Outlined.CreateNewFolder,
                                "New category",
                                Modifier.size(20.dp),
                                tint = if (enabled) colors.primary else LocalContentColor.current,
                            )
                        }
                    }
            }
            val byCategory = tasks.groupBy { it.category }
            categories.forEach { category ->
                val members = byCategory[category].orEmpty()
                val key = "into:$category"
                val open = collapsed[category] != true
                item(key) {
                    Column(
                        Modifier.fillMaxWidth()
                            .background(
                                if (destination == key) colors.secondaryContainer
                                else Color.Transparent
                            )
                    ) {
                        TaskGroup(category.ifEmpty { "Inbox" }, members.count { !it.done }, open) {
                            collapsed[category] = open
                        }
                        if (open && members.isEmpty())
                            Text(
                                if (tasks.isEmpty() && category.isEmpty()) "No tasks yet"
                                else "Drop tasks here",
                                Modifier.padding(bottom = 10.dp),
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.onSurfaceVariant,
                            )
                    }
                }
                if (!open) return@forEach
                listOf(false, true).forEach { done ->
                    val group = members.filter { it.done == done }
                    val folded = expanded[category] != true
                    if (done && group.isNotEmpty())
                        item {
                            TaskGroup("Completed", group.size, !folded) {
                                expanded[category] = folded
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
                                        else Color.Transparent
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
    Row(modifier.fillMaxWidth()) {
        Row(
            Modifier.weight(1f)
                .toggleable(task.done, enabled, Role.Checkbox) { vm.change("toggle", task = task) }
                .heightIn(min = 48.dp)
                .padding(top = 14.dp, bottom = 10.dp)
        ) {
            Icon(
                if (task.done) Icons.Outlined.CheckBox else Icons.Outlined.CheckBoxOutlineBlank,
                null,
                Modifier.padding(top = 1.dp, end = 9.dp).size(18.dp),
                tint = if (task.done) colors.secondary else colors.onSurfaceVariant,
            )
            Text(
                task.text,
                style = MaterialTheme.typography.bodyMedium,
                color = if (task.done) colors.onSurfaceVariant else colors.onSurface,
                textDecoration = if (task.done) TextDecoration.LineThrough else null,
            )
        }
        if (!vm.demo)
            Icon(
                Icons.Outlined.DragIndicator,
                "Hold and drag to move",
                Modifier.padding(top = 16.dp).size(16.dp),
                tint = colors.onSurfaceVariant,
            )
        Box {
            IconButton(enabled = enabled, onClick = { menu = true }) {
                Icon(
                    Icons.Outlined.MoreHoriz,
                    "Actions for ${task.text}",
                    Modifier.size(18.dp),
                    tint = if (enabled) colors.onSurfaceVariant else LocalContentColor.current,
                )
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
