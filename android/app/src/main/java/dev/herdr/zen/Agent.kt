package dev.herdr.zen

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.Security
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import kotlinx.coroutines.*
import org.json.JSONObject

private data class Attachment(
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

@Composable
fun AgentActions(vm: Workspace, modifier: Modifier = Modifier) {
    if (vm.demo) return
    val target = vm.target
    key(target, vm.connection(target), vm.data.session) { AgentControls(vm, target, modifier) }
}

@Composable
private fun AgentControls(vm: Workspace, target: Target, modifier: Modifier) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val resolverContext = LocalContext.current
    val resolver = resolverContext.contentResolver
    val scope = rememberCoroutineScope()
    val key = target to Page.Chat
    val destination = "${target.machine} · ${vm.project?.name} · ${vm.terminal?.display}"
    val session = vm.data.session
    var status by remember { mutableStateOf<JSONObject?>(null) }
    var review by remember { mutableStateOf<JSONObject?>(null) }
    var pickedFor by remember { mutableStateOf<JSONObject?>(null) }
    var attachment by remember { mutableStateOf<Attachment?>(null) }
    var draft by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf("") }
    var refresh by remember { mutableIntStateOf(0) }

    LaunchedEffect(lifecycle, refresh) {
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
                    delay(if (status?.optBoolean("host") == false) 15000 else 4000)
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
                    draft = vm.drafts[key].orEmpty()
                    attachment = file
                    ""
                }
        }
    val current = status
    val permission = current?.optJSONObject("permission")
    val canAttach = current != null
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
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
        if (permission != null) {
            IconButton(enabled = !busy, onClick = { review = current }) {
                Icon(
                    Icons.Outlined.Security,
                    "Review permission",
                    tint = MaterialTheme.colorScheme.primary,
                )
            }
        }
        LaunchedEffect(notice) {
            if (notice.isNotEmpty() && !busy)
                android.widget.Toast.makeText(
                        resolverContext,
                        notice,
                        android.widget.Toast.LENGTH_LONG,
                    )
                    .show()
        }
    }

    review?.let { captured ->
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

    attachment?.let { file ->
        val captured = checkNotNull(pickedFor)
        val owner = captured.getString("owner")
        val send =
            captured.optBoolean("host") && captured.optBoolean("canSend") && session.isNotBlank()
        val image = send && file.preview != null && captured.optBoolean("images")
        val action = if (image) "send" else if (send) "sendFile" else "reference"
        val verb = if (image) "Send image" else if (send) "Send file path" else "Upload"
        AlertDialog(
            onDismissRequest = { attachment = null },
            title = { Text("$verb?") },
            text = {
                Column(
                    Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(destination)
                    Text("${file.name} · ${file.bytes.size} bytes")
                    file.preview?.let {
                        Image(
                            it.asImageBitmap(),
                            "Image preview",
                            Modifier.fillMaxWidth().heightIn(max = 200.dp),
                        )
                    }
                    Text(
                        when {
                            image ->
                                "Send this image and message to ${captured.getString("provider")}."
                            send ->
                                "Upload to a private temporary path and send the path and message to ${captured.getString("provider")}."
                            else ->
                                "Upload to a private temporary path and add it to your draft. Nothing will be sent."
                        }
                    )
                    if (draft.isNotEmpty()) Text(draft, fontFamily = FontFamily.Monospace)
                }
            },
            confirmButton = {
                TextButton(
                    enabled =
                        !busy &&
                            canAttach &&
                            (!send || current?.optBoolean("canSend") == true) &&
                            current?.optString("owner") == owner &&
                            vm.drafts[key].orEmpty() == draft,
                    onClick = {
                        attachment = null
                        perform {
                            var upload: String? = null
                            for (offset in file.bytes.indices step 42000) {
                                val count = minOf(42000, file.bytes.size - offset)
                                notice = "Uploading ${offset * 100 / file.bytes.size}%"
                                val data =
                                    Base64.encodeToString(
                                        file.bytes,
                                        offset,
                                        count,
                                        Base64.NO_WRAP or Base64.URL_SAFE,
                                    )
                                upload =
                                    vm.call(
                                            target,
                                            agentRequest("chunk", owner)
                                                .put("upload", upload)
                                                .put("offset", offset)
                                                .put("data", data),
                                        )
                                        .getString("upload")
                            }
                            check(vm.target == target && vm.drafts[key].orEmpty() == draft)
                            val request =
                                agentRequest(action, owner)
                                    .put("session", session)
                                    .put("upload", upload)
                                    .put("ext", file.ext)
                                    .put("sha256", file.digest)
                                    .put("confirmed", true)
                            if (send) request.put("text", draft)
                            notice = if (send) "Sending…" else "Finishing upload…"
                            val result = vm.call(target, request)
                            if (send) {
                                if (vm.drafts[key].orEmpty() == draft) vm.drafts.remove(key)
                                vm.refresh()
                                if (image) "Image submitted" else "File path submitted"
                            } else {
                                val existing = vm.drafts[key].orEmpty()
                                vm.drafts[key] =
                                    existing +
                                        (if (existing.isEmpty()) "" else " ") +
                                        result.getString("path")
                                "Path added to draft"
                            }
                        }
                    },
                ) {
                    Text(verb)
                }
            },
            dismissButton = { TextButton(onClick = { attachment = null }) { Text("Cancel") } },
        )
    }
}
