package dev.herdr.zen

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.webkit.WebMessage
import android.webkit.WebMessagePort
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import java.io.IOException
import java.io.OutputStream
import java.util.Base64
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout

internal data class TerminalSize(val columns: Int, val rows: Int) {
    companion object {
        fun parse(value: String): TerminalSize? {
            val parts = value.split(',', limit = 3)
            if (parts.size != 2) return null
            val cols = parts[0].toIntOrNull() ?: return null
            val rows = parts[1].toIntOrNull() ?: return null
            return if (cols in 2..1000 && rows in 1..1000) TerminalSize(cols, rows) else null
        }
    }
}

private const val ORIGIN = "https://terminal.invalid"
private const val PAGE = "$ORIGIN/index.html"

private val keys =
    listOf(
        "Esc" to "\u001b",
        "Tab" to "\t",
        "Ctrl+C" to "\u0003",
        "Ctrl+D" to "\u0004",
        "↑" to "\u001b[A",
        "↓" to "\u001b[B",
        "←" to "\u001b[D",
        "→" to "\u001b[C",
        "Enter" to "\r",
        "Del" to "\u007f",
        "Ctrl+Z" to "\u001a",
        "Ctrl+L" to "\u000c",
    )

@Composable
fun LiveTerminal(
    ssh: Ssh,
    target: Target,
    paper: Boolean,
    modifier: Modifier = Modifier,
    promptMode: Boolean = false,
) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var attempt by remember { mutableStateOf(0) }
    key(ssh, target, paper, lifecycle, attempt) {
        var connection by remember { mutableStateOf<TerminalPage?>(null) }
        var status by remember { mutableStateOf("Connecting…") }
        LaunchedEffect(Unit) {
            lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                val page = TerminalPage()
                connection = page
                status = "Connecting…"
                try {
                    page.attach(ssh, target) { status = "" }
                } catch (e: CancellationException) {
                    ensureActive()
                } catch (e: Exception) {
                    // Never render untrusted SSH diagnostics in native controls.
                } finally {
                    page.close()
                    status = "Disconnected"
                }
            }
        }
        Column(modifier.imePadding()) {
            val page = connection
            key(page) {
                if (page != null) {
                    AndroidView(
                        factory = { page.create(it, paper) },
                        modifier = Modifier.weight(1f).fillMaxWidth(),
                        onRelease = {
                            page.close()
                            it.destroy()
                        },
                    )
                }
            }
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Row(Modifier.weight(1f).horizontalScroll(rememberScrollState())) {
                    if (status.isNotEmpty()) Text(status)
                    else
                        for ((label, input) in
                            if (promptMode)
                                keys.sortedBy {
                                    listOf("↑", "↓", "Enter", "Esc", "Tab", "←", "→")
                                        .indexOf(it.first)
                                        .let { n -> if (n < 0) 10 else n }
                                }
                            else keys) {
                            TextButton(onClick = { page?.receive("i$input") }) { Text(label) }
                        }
                }
                TextButton(onClick = { attempt++ }) { Text("Reconnect") }
            }
        }
    }
}

// Each WebView gets one capability, scoped to this attachment and revoked on pause.
private class TerminalPage : WebViewClient() {
    private var port: WebMessagePort? = null
    private var closed = false
    private var theme = "dark"
    private val input = Channel<String>(256)
    private val output = Channel<ByteArray>(256)
    private val ack = Channel<Unit>(1)

    @SuppressLint("SetJavaScriptEnabled")
    fun create(context: Context, paper: Boolean) =
        WebView(context).apply {
            theme = if (paper) "paper" else "dark"
            settings.apply {
                allowFileAccess = false
                allowContentAccess = false
                blockNetworkLoads = true
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                domStorageEnabled = false
                javaScriptCanOpenWindowsAutomatically = false
                javaScriptEnabled = true
                cacheMode = WebSettings.LOAD_NO_CACHE
            }
            isSaveEnabled = false
            importantForAutofill = WebView.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
            webViewClient = this@TerminalPage
            // Network blocking can reject even intercepted HTTPS asset URLs.
            // Bundle the signed APK resources in one document with a fixed origin.
            fun asset(name: String) =
                context.assets.open("terminal/$name").bufferedReader().use { it.readText() }
            val html =
                asset("index.html")
                    .replace(
                        "<link rel=\"stylesheet\" href=\"xterm.css\">",
                        "<style>" + asset("xterm.css") + "</style>",
                    )
                    .replace(Regex("""<script defer src="([a-z.-]+)"></script>""")) { match ->
                        val script = asset(match.groupValues[1])
                        "<script defer src=\"data:application/javascript;base64," +
                            Base64.getEncoder().encodeToString(script.toByteArray()) +
                            "\"></script>"
                    }
            addOnLayoutChangeListener { _, _, top, _, bottom, _, _, _, _ ->
                if (bottom > top && port != null) resize(this)
            }
            loadDataWithBaseURL(PAGE, html, "text/html", "UTF-8", PAGE)
        }

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

    override fun shouldInterceptRequest(
        view: WebView,
        request: WebResourceRequest,
    ): WebResourceResponse? {
        if (request.url.scheme == "data") return null
        return WebResourceResponse("text/plain", "UTF-8", null)
    }

    private fun resize(view: WebView) {
        val h = (view.height / view.resources.displayMetrics.density).toInt()
        if (h > 0)
            view.evaluateJavascript(
                "document.documentElement.style.height=document.body.style.height=document.getElementById('terminal').style.height='${h}px';window.dispatchEvent(new Event('resize'))",
                null,
            )
    }

    override fun onPageFinished(view: WebView, url: String) {
        if (closed || port != null || url != PAGE || view.url != PAGE) return
        val (local, remote) = view.createWebMessageChannel()
        port = local
        local.setWebMessageCallback(
            object : WebMessagePort.WebMessageCallback() {
                override fun onMessage(port: WebMessagePort, message: WebMessage) {
                    message.data?.let(::receive)
                }
            }
        )
        resize(view)
        view.postWebMessage(WebMessage(theme, arrayOf(remote)), Uri.parse(ORIGIN))
    }

    fun receive(data: String) {
        if (closed) return
        if (data == "ack") ack.trySend(Unit)
        else if (data.length > 65537 || input.trySend(data).isFailure) close()
    }

    fun close() {
        if (closed) return
        closed = true
        output.cancel()
        input.cancel()
        ack.cancel()
        port?.close()
        port = null
    }

    suspend fun attach(ssh: Ssh, target: Target, ready: () -> Unit) = coroutineScope {
        val size =
            withTimeout(15000) {
                val first = input.receive()
                if (!first.startsWith('s')) throw IOException("Expected terminal size")
                TerminalSize.parse(first.drop(1)) ?: throw IOException("Invalid terminal size")
            }
        val channel = ssh.terminal(target)
        // Never block JSch's shared session reader on a slow renderer.
        val sink =
            object : OutputStream() {
                override fun write(b: Int) = write(byteArrayOf(b.toByte()), 0, 1)

                override fun write(b: ByteArray, off: Int, len: Int) {
                    if (output.trySend(b.copyOfRange(off, off + len)).isFailure) {
                        output.close(IOException("Terminal output overflow"))
                    }
                }

                override fun close() {
                    output.close()
                }
            }
        try {
            channel.setOutputStream(sink)
            channel.setPtySize(size.columns, size.rows, 0, 0)
            val stdin = channel.outputStream
            runInterruptible(Dispatchers.IO) { channel.connect(CONNECT_MS) }
            ready()
            val writer =
                launch(Dispatchers.IO) {
                    for (event in input) {
                        ensureActive()
                        val payload = event.drop(1)
                        when (event.firstOrNull()) {
                            's' ->
                                TerminalSize.parse(payload)?.let {
                                    channel.setPtySize(it.columns, it.rows, 0, 0)
                                }
                            'i',
                            'b' -> {
                                stdin.write(
                                    if (event[0] == 'b') Base64.getDecoder().decode(payload)
                                    else payload.toByteArray()
                                )
                                stdin.flush()
                            }
                        }
                    }
                }
            for (bytes in output) {
                val local = port ?: break
                // Coalesce bursts of small SSH packets into one xterm write per acknowledgement.
                val batch = java.io.ByteArrayOutputStream(bytes.size)
                batch.write(bytes)
                while (batch.size() < 32768) batch.write(output.tryReceive().getOrNull() ?: break)
                local.postMessage(
                    WebMessage(Base64.getEncoder().encodeToString(batch.toByteArray()))
                )
                withTimeout(15000) { ack.receive() }
            }
            writer.cancel()
        } finally {
            withContext(NonCancellable + Dispatchers.IO) { channel.disconnect() }
        }
    }
}
