package dev.herdr.zen

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CreateNewFolder
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.NoteAdd
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject

private data class ManageEntry(
    val id: String,
    val name: String,
    val parent: String,
    val path: String,
    val revision: String,
) {
    val project
        get() = revision.isNotEmpty()
}

private fun JSONObject.entriesFor(key: String): List<ManageEntry> {
    val array = getJSONArray(key)
    return List(array.length()) { index ->
        val row = array.getJSONObject(index)
        ManageEntry(
            row.getString("id"),
            row.getString("name"),
            row.getString("parent"),
            row.optString("path"),
            row.optString("revision"),
        )
    }
}

private enum class Step(val title: String, val action: String = "") {
    ListItems("Manage"),
    Options("Actions"),
    CreateProject("New project", "createProject"),
    CreateFolder("New folder", "createFolder"),
    RenameProject("Rename project", "renameProject"),
    RenameFolder("Rename folder", "renameFolder"),
    MoveProject("Move project", "moveProject"),
    MoveFolder("Move folder", "moveFolder"),
    Launch("New terminal tab", "launch"),
    Close("Close project?", "closeProject"),
    Ungroup("Ungroup folder?", "ungroup"),
}

@Composable
private fun Choice(
    label: String,
    detail: String = "",
    icon: ImageVector? = null,
    danger: Boolean = false,
    click: () -> Unit,
) {
    TextButton(onClick = click, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
        if (icon != null) {
            Icon(icon, null)
            Spacer(Modifier.width(12.dp))
        }
        Column(Modifier.weight(1f)) {
            Text(label, color = if (danger) colors.error else colors.onSurface)
            if (detail.isNotEmpty())
                Text(
                    detail,
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.onSurfaceVariant,
                )
        }
    }
}

@Composable
fun Manage(vm: Workspace, machine: String, modifier: Modifier = Modifier) {
    if (vm.demo) return
    var open by remember(machine) { mutableStateOf(false) }
    IconButton(onClick = { open = true }, modifier = modifier) {
        Icon(Icons.Outlined.MoreVert, "Manage projects and folders on $machine")
    }
    if (open) key(machine) { Manager(vm, machine) { open = false } }
}

@Composable
private fun Manager(vm: Workspace, machine: String, dismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    var step by remember { mutableStateOf(Step.ListItems) }
    var selected by remember { mutableStateOf<ManageEntry?>(null) }
    var folders by remember { mutableStateOf(emptyList<ManageEntry>()) }
    var projects by remember { mutableStateOf(emptyList<ManageEntry>()) }
    var version by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var name by
        remember(step) {
            mutableStateOf(
                if (step == Step.RenameFolder || step == Step.RenameProject)
                    selected?.name.orEmpty()
                else ""
            )
        }
    var path by remember(step) { mutableStateOf("") }
    val byId = remember(folders) { folders.associateBy { it.id } }
    fun lineage(id: String) = generateSequence(byId[id]) { byId[it.parent] }.take(65).toList()
    fun location(id: String) = lineage(id).asReversed().joinToString(" / ") { it.name }
    val item = selected
    val destructive = step == Step.Close || step == Step.Ungroup
    val form =
        step in listOf(Step.CreateProject, Step.CreateFolder, Step.RenameProject, Step.RenameFolder)

    LaunchedEffect(Unit) {
        try {
            val snapshot = vm.manage(machine, JSONObject().put("action", "list"))
            folders = snapshot.entriesFor("folders")
            projects = snapshot.entriesFor("projects")
            version = snapshot.getString("version")
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: "Could not load projects"
        } finally {
            busy = false
        }
    }

    fun submit(parent: String = "", agent: String = "") {
        if (busy) return
        val request = JSONObject().put("action", step.action).put("version", version)
        if (item != null) request.put(if (item.project) "project" else "folder", item.id)
        if (form) request.put("name", name.trim())
        if (destructive) request.put("confirmed", true)
        when (step) {
            Step.Close -> request.put("revision", item!!.revision)
            Step.Launch -> request.put("agent", agent)
            Step.CreateProject -> request.put("path", path)
            Step.CreateFolder -> request.put("parent", item?.id.orEmpty())
            Step.MoveFolder,
            Step.MoveProject -> request.put("parent", parent)
            else -> Unit
        }
        busy = true
        error = null
        scope.launch {
            var changed = false
            try {
                val result = vm.manage(machine, request)
                check(result.optBoolean("ok")) {
                    result.optString("error", "Refresh before retrying")
                }
                changed = true
                vm.reload(machine)
                dismiss()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                version = ""
                error =
                    if (changed) "Saved. Reconnect to refresh projects."
                    else e.message ?: "Refresh before retrying"
            } finally {
                busy = false
            }
        }
    }

    val back = {
        if (!busy) {
            if (version.isEmpty() || step == Step.ListItems) dismiss()
            else if (item == null || step == Step.Options) {
                selected = null
                step = Step.ListItems
            } else step = Step.Options
        }
    }
    AlertDialog(
        onDismissRequest = back,
        title = { Text(step.title) },
        text = {
            Column(Modifier.fillMaxWidth().verticalScroll(key(step) { rememberScrollState() })) {
                Text(machine, style = MaterialTheme.typography.labelMedium, color = colors.primary)
                if (item != null) {
                    Text(item.name, style = MaterialTheme.typography.titleMedium)
                    Text(
                        listOf(location(item.parent), item.path, item.id)
                            .filter { it.isNotEmpty() }
                            .joinToString(" · "),
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                Spacer(Modifier.height(8.dp))
                if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                else if (error != null) Text(error.orEmpty(), color = colors.error)
                else
                    when (step) {
                        Step.ListItems -> {
                            Choice("New project", icon = Icons.Outlined.NoteAdd) {
                                step = Step.CreateProject
                            }
                            Choice("New folder", icon = Icons.Outlined.CreateNewFolder) {
                                step = Step.CreateFolder
                            }
                            HorizontalDivider()
                            for (entry in projects + folders) {
                                val detail =
                                    listOf(location(entry.parent), entry.path, entry.id)
                                        .filter { it.isNotEmpty() }
                                        .joinToString(" · ")
                                Choice(
                                    entry.name,
                                    detail,
                                    if (entry.project) Icons.Outlined.FolderOpen
                                    else Icons.Outlined.Folder,
                                ) {
                                    selected = entry
                                    step = Step.Options
                                }
                            }
                        }
                        Step.Options ->
                            if (item!!.project) {
                                Choice("New terminal tab") { step = Step.Launch }
                                Choice("Rename project") { step = Step.RenameProject }
                                Choice("Move to folder") { step = Step.MoveProject }
                                Choice("Close project…", danger = true) { step = Step.Close }
                            } else {
                                Choice("New subfolder") { step = Step.CreateFolder }
                                Choice("Rename folder") { step = Step.RenameFolder }
                                Choice("Move folder") { step = Step.MoveFolder }
                                Choice("Ungroup folder…", danger = true) { step = Step.Ungroup }
                            }
                        Step.Launch ->
                            for (agent in listOf("Pi", "Codex", "Claude", "Shell")) {
                                Choice(agent) { submit(agent = agent.lowercase()) }
                            }
                        Step.MoveProject,
                        Step.MoveFolder -> {
                            Text("Choose a destination. Files stay where they are.")
                            if (item!!.parent.isNotEmpty()) Choice("Top level") { submit() }
                            val choices =
                                folders.filter { f ->
                                    f.id != item.parent && (item.project || item !in lineage(f.id))
                                }
                            for (f in choices) Choice(location(f.id), f.id) {
                                submit(parent = f.id)
                            }
                            if (choices.isEmpty() && item.parent.isEmpty())
                                Text("Create another folder first.")
                        }
                        Step.Close ->
                            Text(
                                "This ends all terminals in this project, including running agents. Unsaved work may be lost. Files stay on disk."
                            )
                        Step.Ungroup ->
                            Text(
                                "This removes the virtual folder and moves its projects and subfolders up one level. No files are deleted."
                            )
                        else -> {
                            OutlinedTextField(
                                name,
                                { name = it },
                                singleLine = true,
                                label = { Text("Name") },
                            )
                            if (step == Step.CreateProject) {
                                OutlinedTextField(
                                    path,
                                    { path = it },
                                    singleLine = true,
                                    label = { Text("Absolute directory") },
                                    supportingText = {
                                        Text("Use an existing directory on this device.")
                                    },
                                )
                            }
                        }
                    }
            }
        },
        confirmButton = {
            if ((form || destructive) && error == null) {
                Button(
                    onClick = { submit() },
                    enabled =
                        !busy &&
                            (destructive ||
                                name.isNotBlank() &&
                                    (step != Step.CreateProject || path.startsWith('/'))),
                    colors =
                        if (destructive)
                            ButtonDefaults.buttonColors(
                                containerColor = colors.error,
                                contentColor = colors.onError,
                            )
                        else ButtonDefaults.buttonColors(),
                ) {
                    Text(
                        when (step) {
                            Step.Close -> "Close project"
                            Step.Ungroup -> "Ungroup"
                            Step.CreateFolder,
                            Step.CreateProject -> "Create"
                            else -> "Save"
                        }
                    )
                }
            }
        },
        dismissButton = {
            TextButton(onClick = back, enabled = !busy) {
                Text(
                    if (step == Step.ListItems || error != null) "Done"
                    else if (destructive || form) "Cancel" else "Back"
                )
            }
        },
    )
}
