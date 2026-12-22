package dev.herdr.zen

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.*
import androidx.compose.ui.unit.*

@Composable
fun TaskList(vm: Workspace, modifier: Modifier = Modifier): Unit =
    key(vm.target) {
        val tasks = vm.data.tasks
        val enabled = !vm.busy && (vm.demo || vm.data.revision.isNotBlank())
        var folded by remember { mutableStateOf(true) }
        var selected by remember { mutableStateOf<Task?>(null) }
        var deleting by remember { mutableStateOf(false) }
        LazyColumn(modifier.fillMaxWidth()) {
            item {
                Text(
                    "Field Notes",
                    Modifier.fillMaxWidth().padding(vertical = 18.dp),
                    fontFamily = FontFamily.Serif,
                    textAlign = TextAlign.Center,
                    fontSize = 23.sp,
                )
            }
            if (tasks.isEmpty()) item { Text("No tasks yet", color = colors.onSurfaceVariant) }
            listOf(false, true).forEach { done ->
                val group = tasks.filter { it.done == done }
                if (done && group.isNotEmpty())
                    item {
                        TextButton(onClick = { folded = !folded }) {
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
                        var menu by remember(task, tasks) { mutableStateOf(false) }
                        Row(
                            Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Row(
                                Modifier.weight(1f)
                                    .toggleable(task.done, enabled, Role.Checkbox) {
                                        vm.change("toggle", task = task)
                                    }
                                    .heightIn(min = 48.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Checkbox(
                                    task.done,
                                    null,
                                    Modifier.padding(10.dp),
                                    enabled = enabled,
                                )
                                Text(
                                    task.text,
                                    Modifier.padding(vertical = 8.dp),
                                    textDecoration = if (done) TextDecoration.LineThrough else null,
                                )
                            }
                            Box {
                                IconButton(enabled = enabled, onClick = { menu = true }) {
                                    Icon(Icons.Outlined.MoreVert, "Actions for ${task.text}")
                                }
                                DropdownMenu(menu && enabled, { menu = false }) {
                                    DropdownMenuItem(
                                        text = { Text("Edit") },
                                        onClick = {
                                            menu = false
                                            deleting = false
                                            selected = task
                                        },
                                    )
                                    listOf(-1 to "Move up", 1 to "Move down").forEach {
                                        (delta, label) ->
                                        val targetTask = group.getOrNull(i + delta)
                                        DropdownMenuItem(
                                            text = { Text(label) },
                                            enabled = targetTask != null,
                                            onClick = {
                                                menu = false
                                                if (targetTask != null)
                                                    vm.change(
                                                        "move",
                                                        text = targetTask.line.toString(),
                                                        task = task,
                                                    )
                                            },
                                        )
                                    }
                                    DropdownMenuItem(
                                        text = { Text("Delete", color = colors.error) },
                                        onClick = {
                                            menu = false
                                            deleting = true
                                            selected = task
                                        },
                                    )
                                }
                            }
                        }
                    }
            }
        }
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
