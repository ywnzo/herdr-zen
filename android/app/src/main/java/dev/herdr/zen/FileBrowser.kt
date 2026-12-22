package dev.herdr.zen

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

private data class Entry(val name: String, val directory: Boolean, val status: String = "")

// Snapshot changes use Git porcelain v1, including C-quoted UTF-8 bytes.
private fun changeEntry(row: String): Entry? {
    val status = row.take(2).trim()
    var path = row.drop(3)
    if ('R' in status || 'C' in status) path = path.substringAfter(" -> ")
    if (path.startsWith('"') && path.endsWith('"')) {
        // Never reinterpret a control escape (e.g. backslash-n) as a different file.
        if (Regex("""\\[^0-7"]""").containsMatchIn(path)) return null
        path =
            Regex("""(?:\\[0-7]{3})+|\\.""").replace(path.removeSurrounding("\"")) { match ->
                val escaped = match.value
                if (escaped.length == 2) escaped.drop(1)
                else
                    escaped
                        .chunked(4)
                        .map { it.drop(1).toInt(8).toByte() }
                        .toByteArray()
                        .decodeToString()
            }
    }
    if (path.isBlank() || path.split('/').any { it.startsWith('.') }) return null
    return Entry(path.trimEnd('/'), path.endsWith('/'), status)
}

@Composable
fun FileBrowser(vm: Workspace, page: Page, modifier: Modifier = Modifier): Unit =
    key(vm.target, vm.demo, page) {
        val target = vm.target
        val changes = page == Page.Changes
        val demo = vm.demo
        val edits = remember { mutableStateMapOf<String, String>() }
        var folder by remember { mutableStateOf("") }
        var selected by remember { mutableStateOf<String?>(null) }
        var action by remember(folder) { mutableStateOf<BrowserAction?>(null) }
        var reload by remember { mutableIntStateOf(0) }
        fun refresh() {
            reload++
            if (vm.target == target) vm.refresh()
        }
        var entries by remember(folder) { mutableStateOf<List<Entry>?>(null) }
        var truncated by remember(folder) { mutableStateOf(false) }
        var error by remember(folder) { mutableStateOf(false) }
        val prefix = if (folder.isEmpty()) "" else "$folder/"
        val atChanges = changes && folder.isEmpty()
        val snapshot = vm.data
        LaunchedEffect(folder, reload, if (atChanges) snapshot.changes else snapshot.files) {
            error = false
            truncated = false
            entries = null
            try {
                entries =
                    when {
                        atChanges ->
                            snapshot.changes.mapNotNull { changeEntry(if (demo) " $it" else it) }
                        demo ->
                            snapshot.files
                                .filter { it.startsWith(prefix) }
                                .map {
                                    val name = it.removePrefix(prefix)
                                    Entry(name.substringBefore('/'), '/' in name)
                                }
                                .distinct()
                                .sortedByDescending { it.directory }
                        else -> {
                            val result =
                                vm.call(target, target.request("browse").put("path", folder))
                            truncated = result.optBoolean("truncated")
                            val rows = result.getJSONArray("entries")
                            List(rows.length()) { i ->
                                val row = rows.getJSONObject(i)
                                Entry(row.getString("name"), row.getBoolean("directory"))
                            }
                        }
                    }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                error = true
            }
        }
        fun up() {
            folder = folder.substringBeforeLast('/', "")
        }
        BackHandler(folder.isNotEmpty() && selected == null) { up() }
        Column(modifier.fillMaxWidth()) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (folder.isNotEmpty())
                    Tool("Parent folder", Icons.AutoMirrored.Outlined.ArrowBack) { up() }
                Text(
                    folder.ifEmpty { if (changes) "Changes against HEAD" else "Project root" },
                    Modifier.weight(1f),
                    color = colors.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    fontSize = 14.sp,
                )
                if (!demo)
                    Tool("Refresh", Icons.Outlined.Refresh) {
                        if (atChanges) vm.refresh() else reload++
                    }
            }
            if (!demo) {
                Row(Modifier.horizontalScroll(rememberScrollState())) {
                    if (atChanges) {
                        for (item in
                            listOf(
                                BrowserAction.Commit,
                                BrowserAction.Pull,
                                BrowserAction.Push,
                            )) TextButton(onClick = { action = item }) { Text(item.label) }
                    } else {
                        TextButton(onClick = { action = BrowserAction.Create }) { Text("New file") }
                    }
                }
            }
            when {
                error -> Text("Cannot read folder. Refresh to retry.", color = colors.error)
                entries == null -> LinearProgressIndicator(Modifier.fillMaxWidth())
                entries.isNullOrEmpty() ->
                    Text(if (atChanges) "No visible changes" else "No visible files")
                else ->
                    key(folder) {
                        LazyColumn {
                            items(entries.orEmpty()) { entry ->
                                val path = prefix + entry.name
                                Row(
                                    Modifier.fillMaxWidth()
                                        .clickable {
                                            if (entry.directory) folder = path else selected = path
                                        }
                                        .heightIn(min = 48.dp)
                                        .padding(vertical = 6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    if (entry.directory)
                                        Icon(Icons.Outlined.Folder, "Folder", tint = colors.primary)
                                    else if (atChanges) Text(entry.status, color = colors.secondary)
                                    else
                                        Icon(
                                            Icons.Outlined.Description,
                                            null,
                                            tint = colors.onSurfaceVariant,
                                        )
                                    Text(
                                        entry.name,
                                        Modifier.padding(start = 10.dp),
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 14.sp,
                                    )
                                }
                            }
                            if (truncated) item { Text("Showing the first 500 entries") }
                        }
                    }
            }
        }
        action?.let { ActionDialog(vm, target, it, prefix, "", { action = null }) { refresh() } }
        selected?.let { path ->
            FileDialog(vm, target, path, changes, edits, ::refresh) { selected = null }
        }
    }

@Composable
private fun FileDialog(
    vm: Workspace,
    target: Target,
    path: String,
    changes: Boolean,
    edits: MutableMap<String, String>,
    refresh: () -> Unit,
    close: () -> Unit,
) {
    val demo = vm.demo
    val scope = rememberCoroutineScope()
    var diff by remember { mutableStateOf(changes) }
    var original by remember(diff) { mutableStateOf<String?>(null) }
    var revision by remember { mutableStateOf("") }
    var text by remember { mutableStateOf("") }
    var editing by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var confirmation by remember { mutableStateOf<String?>(null) }
    var action by remember { mutableStateOf<BrowserAction?>(null) }
    val dirty = editing && original != text
    fun dismiss() {
        if (!saving) {
            if (dirty) confirmation = "Discard"
            else if (changes && !diff) {
                editing = false
                diff = true
            } else close()
        }
    }
    LaunchedEffect(diff) {
        error = null
        try {
            if (demo) {
                val sample =
                    edits[path]
                        ?: when (path) {
                            "TODO.md" ->
                                vm.data.tasks.joinToString("\n") {
                                    "- [${if (it.done) "x" else " "}] ${it.text}"
                                }
                            "tests/Layout.kt" -> "fun compact() = width < 600"
                            else -> "fun main() = println(\"${target.project}\")"
                        }
                text =
                    if (diff)
                        "--- a/$path\n+++ b/$path\n@@ -1 +1 @@\n-// Demo\n+" +
                            sample.replace("\n", "\n+")
                    else sample
            } else {
                val request = target.request(if (diff) "diff" else "open").put("path", path)
                val result = vm.call(target, request)
                text = result.getString(if (diff) "diff" else "text")
                revision = result.getString("revision")
            }
            original = text
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            error =
                if (diff) "Diff unavailable. Check Git history and file size."
                else "Cannot open file. Choose a public UTF-8 text file up to 48 KiB."
        }
    }
    fun save() {
        saving = true
        error = null
        scope.launch {
            try {
                if (demo) edits[path] = text
                else {
                    val request =
                        target
                            .request("save")
                            .put("path", path)
                            .put("revision", revision)
                            .put("text", text)
                    if (request.toString().toByteArray().size > 65_536) {
                        error = "Encoded request exceeds 64 KiB. Shorten the file before saving."
                        return@launch
                    }
                    val result = vm.call(target, request)
                    check(result.getBoolean("ok"))
                    revision = result.getString("revision")
                    if (target == vm.target) vm.refresh()
                }
                original = text
                editing = false
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                error = "Save not confirmed. Copy your edits before reopening to check for changes."
            } finally {
                saving = false
            }
        }
    }
    Dialog(
        onDismissRequest = ::dismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Surface(Modifier.fillMaxSize()) {
            Column(Modifier.safeDrawingPadding().imePadding().padding(horizontal = 12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = ::dismiss, enabled = !saving) {
                        if (changes && !diff)
                            Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back to diff")
                        else Icon(Icons.Outlined.Close, "Close file")
                    }
                    Text(path, Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis)
                    when {
                        diff -> TextButton(onClick = { diff = false }) { Text("Open file") }
                        editing ->
                            TextButton(
                                enabled = dirty && !saving,
                                onClick = {
                                    if (text.toByteArray().size > 48 * 1024)
                                        error = "File exceeds 48 KiB."
                                    else confirmation = "Save"
                                },
                            ) {
                                Text(if (saving) "Saving…" else "Save")
                            }
                        original != null ->
                            TextButton(onClick = { editing = true }) { Text("Edit") }
                    }
                }
                if (!demo && !editing && original != null) {
                    Row(Modifier.horizontalScroll(rememberScrollState())) {
                        TextButton(onClick = { action = BrowserAction.Stage }) { Text("Stage") }
                        TextButton(onClick = { action = BrowserAction.Unstage }) { Text("Unstage") }
                        if (!diff) {
                            TextButton(onClick = { action = BrowserAction.Rename }) {
                                Text("Rename")
                            }
                            TextButton(onClick = { action = BrowserAction.Delete }) {
                                Text("Delete", color = colors.error)
                            }
                        }
                    }
                }
                if (demo)
                    Text("Demo · edits last until you leave this panel", color = colors.secondary)
                error?.let {
                    Text(
                        it,
                        Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                        color = colors.error,
                    )
                }
                when {
                    original == null ->
                        if (error == null) LinearProgressIndicator(Modifier.fillMaxWidth())
                    editing ->
                        OutlinedTextField(
                            text,
                            {
                                text = it
                                error = null
                            },
                            Modifier.weight(1f).fillMaxWidth().padding(vertical = 8.dp),
                            readOnly = saving,
                            label = { Text("File contents") },
                            textStyle =
                                LocalTextStyle.current.copy(
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 14.sp,
                                ),
                        )
                    diff && text.isNotEmpty() -> {
                        val lines = remember(text) { text.lines() }
                        SelectionContainer(Modifier.weight(1f)) {
                            LazyColumn(Modifier.fillMaxWidth()) {
                                items(lines) { line ->
                                    Text(
                                        line,
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 14.sp,
                                        lineHeight = 20.sp,
                                        color =
                                            when {
                                                line.startsWith('+') -> colors.secondary
                                                line.startsWith('-') -> colors.primary
                                                line.startsWith("@@") -> colors.onSurfaceVariant
                                                else -> colors.onSurface
                                            },
                                    )
                                }
                            }
                        }
                    }
                    else ->
                        SelectionContainer(
                            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState())
                        ) {
                            Text(
                                text.ifEmpty { if (diff) "No text changes" else "Empty file" },
                                fontFamily = FontFamily.Monospace,
                                fontSize = 14.sp,
                                lineHeight = 20.sp,
                            )
                        }
                }
            }
        }
    }
    action?.let {
        ActionDialog(vm, target, it, path, revision, { action = null }) {
            close()
            refresh()
        }
    }
    confirmation?.let { action ->
        AlertDialog(
            onDismissRequest = { confirmation = null },
            title = { Text("$action changes?") },
            text = {
                Text("${target.project} · $path", Modifier.verticalScroll(rememberScrollState()))
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirmation = null
                        if (action == "Save") save()
                        else if (changes) {
                            editing = false
                            diff = true
                        } else close()
                    }
                ) {
                    Text(action)
                }
            },
            dismissButton = { TextButton(onClick = { confirmation = null }) { Text("Cancel") } },
        )
    }
}
