package dev.herdr.zen

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

internal enum class BrowserAction(val label: String, val op: String = "git") {
    Create("Create file", "create"),
    Rename("Rename", "rename"),
    Delete("Delete", "deleteFile"),
    Stage("Stage"),
    Unstage("Unstage"),
    Commit("Commit"),
    Pull("Pull (ff-only)"),
    Push("Push"),
}

@Composable
internal fun ActionDialog(
    vm: Workspace,
    target: Target,
    action: BrowserAction,
    path: String,
    fileRevision: String,
    dismiss: () -> Unit,
    complete: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val git = action.op == "git"
    val naming = action == BrowserAction.Create || action == BrowserAction.Rename
    val message = action == BrowserAction.Commit
    var input by remember { mutableStateOf("") }
    var summary by remember { mutableStateOf("") }
    var revision by remember { mutableStateOf(fileRevision) }
    var loading by remember { mutableStateOf(git) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun request() =
        target.request(action.op).apply {
            put("path", if (action == BrowserAction.Create) path + input else path)
            if (git) {
                put("action", action.name.lowercase())
                if (path.isNotEmpty()) put("fileRevision", fileRevision)
            }
        }

    LaunchedEffect(Unit) {
        if (!git) return@LaunchedEffect
        try {
            val result = vm.call(target, request().put("preview", true))
            summary = result.getString("summary")
            revision = result.getString("revision")
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            error =
                when (action) {
                    BrowserAction.Commit -> "Check that 1–50 public text files are staged."
                    BrowserAction.Pull -> "Check origin and start with a clean working tree."
                    BrowserAction.Push -> "Check the branch and origin on the host."
                    else -> "Unavailable. Reopen the file to check for changes."
                }
        } finally {
            loading = false
        }
    }

    fun confirm() {
        if (busy || target != vm.target) return
        busy = true
        scope.launch {
            try {
                val command = request().put("confirm", true).put("revision", revision)
                if (action == BrowserAction.Rename) command.put("name", input)
                if (message) command.put("message", input)
                check(vm.call(target, command).getBoolean("ok"))
                dismiss()
                complete()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                error = "Action not confirmed. Refresh and check the project before retrying."
            } finally {
                busy = false
            }
        }
    }
    val valid =
        when {
            naming ->
                input.isNotBlank() && !input.startsWith('.') && '/' !in input && '\\' !in input
            message -> input.isNotBlank() && input.toByteArray().size <= 4096
            else -> true
        }
    AlertDialog(
        onDismissRequest = { if (!busy) dismiss() },
        title = { Text("${action.label}?") },
        text = {
            Column(
                Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(target.project)
                if (path.isNotEmpty()) Text(path)
                if (loading || busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                if (summary.isNotEmpty()) Text(summary)
                when (action) {
                    BrowserAction.Delete ->
                        Text("Permanently remove this file from disk.", color = colors.error)
                    BrowserAction.Stage ->
                        Text("Replace the staged version with the entire working change.")
                    BrowserAction.Unstage ->
                        Text("Reset the staged version to HEAD. Keep the working file unchanged.")
                    BrowserAction.Push ->
                        Text(
                            "Publish all outgoing commits to the same branch on origin. Only use trusted projects."
                        )
                    BrowserAction.Pull ->
                        Text(
                            "Fast-forward from the same branch on origin. This updates local files. Only use trusted projects."
                        )
                    else -> Unit
                }
                if (naming || message)
                    OutlinedTextField(
                        input,
                        { input = it },
                        readOnly = busy,
                        singleLine = naming,
                        label = { Text(if (message) "Commit message" else "New file name") },
                    )
                error?.let { Text(it, color = colors.error) }
            }
        },
        confirmButton = {
            TextButton(onClick = ::confirm, enabled = valid && !loading && !busy && error == null) {
                Text(action.label)
            }
        },
        dismissButton = { TextButton(onClick = dismiss, enabled = !busy) { Text("Cancel") } },
    )
}
