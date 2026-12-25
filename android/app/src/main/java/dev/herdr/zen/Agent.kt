package dev.herdr.zen

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.Security
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import kotlinx.coroutines.*
import org.json.JSONObject

internal data class Attachment(
    val name: String,
    val bytes: ByteArray,
    val ext: String,
    val preview: Bitmap?,
    val digest: String,
)

private fun readAttachment(resolver: ContentResolver, uri: Uri): Attachment {
    require(uri.scheme == "content")
    val name =
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst()) it.getString(0) else null
        } ?: "Document"
    val bytes =
        checkNotNull(resolver.openInputStream(uri)).use { input ->
            val out = ByteArrayOutputStream()
            val buffer = ByteArray(32768)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                require(count > 0 && out.size() + count <= 5 * 1024 * 1024)
                out.write(buffer, 0, count)
            }
            require(out.size() > 0)
            out.toByteArray()
        }
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    val imageExt =
        when (options.outMimeType) {
            "image/png" -> "png"
            "image/jpeg" -> "jpg"
            "image/gif" -> "gif"
            "image/webp" -> "webp"
            else -> null
        }
    val preview =
        imageExt?.let {
            options.inJustDecodeBounds = false
            while (
                maxOf(options.outWidth, options.outHeight) / options.inSampleSize.coerceAtLeast(1) >
                    512
            ) options.inSampleSize = options.inSampleSize.coerceAtLeast(1) * 2
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
        }
    val ext =
        imageExt
            ?: name.substringAfterLast('.', "").lowercase().takeIf {
                it.matches(Regex("[a-z0-9]{1,10}")) && it != "part"
            }
            ?: "bin"
    val digest =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
    return Attachment(name, bytes, ext, preview, digest)
}

private fun agentRequest(action: String, owner: String) =
    JSONObject().put("op", "agent").put("action", action).put("owner", owner)

internal fun visibleCommand(command: String) = buildString {
    for (c in command) {
        if (c != '\n' && c != '\t' && (c.isISOControl() || c.category == CharCategory.FORMAT))
            append("\\u" + c.code.toString(16).padStart(4, '0'))
        else append(c)
    }
}

@Composable
private fun CommandReview(command: String, busy: Boolean, respond: (String) -> Unit) {
    var expanded by remember { mutableStateOf(true) }
    val scroll = rememberScrollState()
    val colors = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth().padding(bottom = 8.dp)) {
        HorizontalDivider()
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.heightIn(min = 48.dp),
        ) {
            Icon(
                Icons.Outlined.Security,
                null,
                tint = colors.primary,
                modifier = Modifier.size(19.dp),
            )
            Text(
                "Run this command?",
                Modifier.weight(1f).padding(start = 9.dp),
                style = MaterialTheme.typography.titleMedium,
            )
            if (
                !expanded ||
                    scroll.maxValue > 0 ||
                    scroll.viewportSize >
                        with(androidx.compose.ui.platform.LocalDensity.current) {
                            228.dp.roundToPx()
                        }
            )
                TextButton(onClick = { expanded = !expanded }) {
                    Text(if (expanded) "Collapse" else "Expand")
                }
        }
        Surface(
            modifier = Modifier.weight(1f, fill = false),
            color = colors.surfaceVariant,
            shape = MaterialTheme.shapes.medium,
        ) {
            SelectionContainer {
                Text(
                    remember(command) { visibleCommand(command) },
                    Modifier.fillMaxWidth()
                        .heightIn(
                            max = if (expanded) androidx.compose.ui.unit.Dp.Unspecified else 228.dp
                        )
                        .verticalScroll(scroll)
                        .padding(12.dp),
                    fontFamily = FontFamily.Monospace,
                    fontSize = 13.sp,
                    lineHeight = 19.sp,
                    softWrap = true,
                )
            }
        }
        Row(
            Modifier.fillMaxWidth().padding(top = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            OutlinedButton(
                enabled = !busy,
                modifier = Modifier.weight(1f),
                onClick = { respond("No") },
            ) {
                Text("Deny")
            }
            Button(enabled = !busy, modifier = Modifier.weight(1f), onClick = { respond("Yes") }) {
                Text("Approve")
            }
        }
    }
}

internal fun commandPrompt(screen: String): String? {
    val start = screen.lastIndexOf("Dangerous command:")
    if (start < 0) return null
    val end = screen.lastIndexOf("Allow?")
    if (end <= start) return null
    return "⚠️ " + screen.substring(start, end + "Allow?".length)
}

@Composable
fun AgentActions(vm: Workspace, placeholder: String) {
    val target = vm.target
    key(target, vm.connection(target), vm.data.session) { AgentControls(vm, target, placeholder) }
}

@Composable
private fun AgentControls(vm: Workspace, target: Target, placeholder: String) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val resolverContext = LocalContext.current
    val resolver = resolverContext.contentResolver
    val scope = rememberCoroutineScope()
    val destination = "${target.machine} · ${vm.project?.name} · ${vm.terminal?.display}"
    val session = vm.data.session
    var status by remember { mutableStateOf<JSONObject?>(null) }
    var review by remember { mutableStateOf<JSONObject?>(null) }
    var pickedFor by remember { mutableStateOf<JSONObject?>(null) }

    var busy by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf("") }
    var refresh by remember { mutableIntStateOf(0) }

    val active = vm.terminal?.state in listOf("blocked", "working")
    LaunchedEffect(lifecycle, refresh, active) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            try {
                while (isActive) {
                    if (!busy) {
                        status =
                            try {
                                vm.call(target, agentRequest("status", "").put("session", session))
                            } catch (e: CancellationException) {
                                throw e
                            } catch (_: Exception) {
                                null
                            }
                    }
                    delay(if (status?.optBoolean("host") == false && !active) 15000 else 2000)
                }
            } finally {
                status = null
            }
        }
    }

    fun perform(block: suspend () -> String) {
        if (busy) return
        busy = true
        notice = "Working…"
        scope.launch {
            try {
                notice = block()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                notice = "Not confirmed. Check chat before retrying."
            } finally {
                busy = false
                refresh++
            }
        }
    }

    val picker =
        rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            if (uri != null && pickedFor != null)
                perform {
                    val file =
                        try {
                            withContext(Dispatchers.IO) { readAttachment(resolver, uri) }
                        } catch (e: CancellationException) {
                            throw e
                        } catch (_: Exception) {
                            return@perform "Choose a readable, nonempty file up to 5 MiB."
                        }
                    val id = target to session
                    val files = vm.attachments[id].orEmpty()
                    if (vm.target != target || vm.data.session != session || vm.busy)
                        return@perform "Conversation changed. Choose the file again."
                    if (
                        !canAdd(files, file) ||
                            vm.attachments.values.flatten().sumOf { it.file.bytes.size } +
                                file.bytes.size > 20 * 1024 * 1024
                    )
                        return@perform "Up to 5 files per message and 20 MiB across drafts."
                    vm.attachments[id] =
                        files + PendingFile(file, requireNotNull(pickedFor).getString("owner"))
                    ""
                }
        }
    val current = status
    val permission = current?.optJSONObject("permission")

    val prompt = current?.optJSONObject("prompt")
    val hosted = vm.terminal?.chat == true || current?.optBoolean("host") == true
    val blocked = vm.terminal?.state == "blocked"
    val live =
        if (hosted || !(blocked || vm.terminal?.state == "working")) null
        else remember(blocked, vm.data.screen) { terminalPrompt(vm.data.screen, blocked) }
    var answering by remember { mutableStateOf(false) }
    val command = permission?.optString("command").orEmpty()
    if (answering && command.isEmpty() && !hosted && (blocked || live != null)) {
        vm.connection(target)?.let { ssh ->
            Column(Modifier.fillMaxWidth().fillMaxHeight(0.75f)) {
                TextButton(onClick = { answering = false }) { Text("Back to chat") }
                LiveTerminal(
                    ssh,
                    target,
                    vm.paper,
                    Modifier.weight(1f).fillMaxWidth(),
                    promptMode = true,
                )
            }
        }
        return
    }
    LaunchedEffect(blocked, live) { if (!blocked && live == null) answering = false }
    if (command.isNotEmpty() && permission != null) {
        key(permission.getString("fingerprint")) {
            CommandReview(command, busy) { choice ->
                perform {
                    vm.call(
                        target,
                        agentRequest("answer", current.getString("owner"))
                            .put("session", session)
                            .put("review", permission.getString("review"))
                            .put("choice", choice)
                            .put("confirmed", true),
                    )
                    status = null
                    if (choice == "Yes") "Approved" else "Denied"
                }
            }
        }
    } else if (permission != null || prompt != null || blocked || live != null) {
        val body =
            permission?.getString("body")
                ?: prompt?.let {
                    listOf(
                            it.getString("body"),
                            it.getJSONArray("questions").getJSONObject(0).optString("question"),
                        )
                        .filter { line -> line.isNotBlank() }
                        .distinct()
                        .joinToString("\n")
                }
                ?: live
        Column(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
            HorizontalDivider()
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Security, null, tint = MaterialTheme.colorScheme.primary)
                Text("Needs your input", Modifier.weight(1f).padding(8.dp))
                if (permission != null || prompt != null) {
                    TextButton(enabled = !busy, onClick = { review = current }) {
                        Text(if (prompt != null) "Answer" else "Review permission")
                    }
                } else if (!hosted) {
                    TextButton(onClick = { answering = true }) { Text("Answer in terminal") }
                }
            }
            key(body) {
                Text(
                    body
                        ?: if (hosted) "Check the prompt in desktop Chat."
                        else "Open the terminal to review the prompt.",
                    Modifier.heightIn(max = 164.dp).verticalScroll(rememberScrollState()),
                    style = MaterialTheme.typography.bodySmall,
                    fontFamily = FontFamily.Monospace,
                )
            }
        }
    } else
        Composer(vm, Page.Chat, placeholder) {
            IconButton(
                enabled = !busy && !vm.busy,
                onClick = {
                    if (current == null) {
                        refresh++
                        android.widget.Toast.makeText(
                                resolverContext,
                                "Attachment service unavailable. Reconnect with the Zen bridge update enabled.",
                                android.widget.Toast.LENGTH_LONG,
                            )
                            .show()
                    } else {
                        pickedFor = current
                        picker.launch(arrayOf("*/*"))
                    }
                },
            ) {
                if (busy) CircularProgressIndicator(Modifier.size(18.dp))
                else Icon(Icons.Outlined.AttachFile, "Attach a file up to 5 MiB")
            }
        }
    LaunchedEffect(notice) {
        if (notice.isNotEmpty() && !busy)
            android.widget.Toast.makeText(resolverContext, notice, android.widget.Toast.LENGTH_LONG)
                .show()
    }

    review?.let { captured ->
        captured.optJSONObject("prompt")?.let { original ->
            val same = prompt?.optString("fingerprint") == original.getString("fingerprint")
            Questions(original, destination, same && !busy, { review = null }) { answers ->
                if (same && prompt != null) {
                    review = null
                    perform {
                        vm.call(
                            target,
                            agentRequest("answer", captured.getString("owner"))
                                .put("review", prompt.getString("review"))
                                .put("answers", answers)
                                .put("confirmed", true),
                        )
                        "Answer sent"
                    }
                }
            }
            return
        }
        val dialog = captured.getJSONObject("permission")
        val choices = dialog.getJSONArray("choices")
        var expired by remember(captured) { mutableStateOf(false) }
        LaunchedEffect(captured) {
            delay(80000)
            expired = true
        }
        val fresh =
            !expired && permission?.optString("fingerprint") == dialog.getString("fingerprint")
        AlertDialog(
            onDismissRequest = { review = null },
            title = { Text("Review permission") },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    Text("$destination · ${captured.getString("provider")}")
                    Spacer(Modifier.height(12.dp))
                    Text(dialog.getString("body"), fontFamily = FontFamily.Monospace)
                    HorizontalDivider(Modifier.padding(vertical = 12.dp))
                    if (!fresh) Text("Request changed or unavailable. Close and review again.")
                    repeat(choices.length()) { index ->
                        val choice = choices.getJSONObject(index)
                        OutlinedButton(
                            modifier = Modifier.fillMaxWidth(),
                            enabled = !busy && fresh,
                            onClick = {
                                review = null
                                perform {
                                    vm.call(
                                        target,
                                        agentRequest("answer", captured.getString("owner"))
                                            .put("review", dialog.getString("review"))
                                            .put("choice", choice.getString("id"))
                                            .put("confirmed", true),
                                    )
                                    "Permission answered"
                                }
                            },
                        ) {
                            Text(
                                listOf(choice.getString("label"), choice.optString("description"))
                                    .filter { it.isNotBlank() }
                                    .joinToString("\n")
                            )
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { review = null }) { Text("Close") } },
        )
    }
}

internal data class PendingFile(val file: Attachment, val owner: String)

internal fun canAdd(files: List<*>, file: Attachment) =
    files.size < 5 && file.bytes.size in 1..5 * 1024 * 1024

internal fun attachmentText(text: String, paths: List<String>) =
    listOf(paths.joinToString("\n") { "[File available at: $it]" }, text)
        .filter { it.isNotEmpty() }
        .joinToString("\n\n")

internal suspend fun Workspace.sendFiles(
    selected: Target,
    session: String,
    files: List<PendingFile>,
    text: String,
) {
    fun verify() {
        check(
            target == selected &&
                data.session == session &&
                drafts[selected to Page.Chat].orEmpty() == text
        ) {
            "Draft changed"
        }
    }
    verify()
    val status = call(selected, agentRequest("status", "").put("session", session))
    val owner = status.getString("owner")
    check(files.all { it.owner == owner }) { "Agent changed. Remove and reattach files." }
    val image =
        if (status.optBoolean("canSend") && status.optBoolean("images"))
            files.firstOrNull { it.file.preview != null }
        else null
    val paths = mutableListOf<String>()
    for (entry in files.sortedBy { it === image }) {
        val file = entry.file
        var upload: String? = null
        for (offset in file.bytes.indices step 42000) {
            verify()
            val bytes =
                Base64.encodeToString(
                    file.bytes,
                    offset,
                    minOf(42000, file.bytes.size - offset),
                    Base64.NO_WRAP or Base64.URL_SAFE,
                )
            upload =
                call(
                        selected,
                        agentRequest("chunk", owner)
                            .put("upload", upload)
                            .put("offset", offset)
                            .put("data", bytes),
                    )
                    .getString("upload")
        }
        verify()
        val request =
            agentRequest(if (entry === image) "send" else "reference", owner)
                .put("session", session)
                .put("upload", upload)
                .put("ext", file.ext)
                .put("sha256", file.digest)
                .put("confirmed", true)
        if (entry === image) {
            check(call(selected, request.put("text", attachmentText(text, paths))).getBoolean("ok"))
            return
        }
        paths.add(call(selected, request).getString("path"))
    }
    verify()
    check(
        call(
                selected,
                selected
                    .request("send")
                    .put("session", session)
                    .put("text", attachmentText(text, paths)),
            )
            .getBoolean("ok")
    )
}
