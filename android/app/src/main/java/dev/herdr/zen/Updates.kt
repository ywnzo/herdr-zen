package dev.herdr.zen

import android.app.Application
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.OutputStream
import java.net.URL
import java.security.MessageDigest
import javax.net.ssl.HttpsURLConnection
import kotlinx.coroutines.*
import org.json.JSONArray

private const val REPO = "ywnzo/herdr-zen"
private val tag = Regex("android-([1-9][0-9]{0,8})")
private val apk = Regex("""Herdr-Zen-([0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}(?:-rc[0-9]{1,5})?)\.apk""")
private val sha = Regex("sha256:[a-f0-9]{64}")

internal data class Update(val code: Long, val version: String, val size: Long, val hash: String) {
    fun matches(
        pkg: String,
        build: Long,
        name: String?,
        installed: Set<String>,
        archive: Set<String>,
    ) =
        pkg == "dev.herdr.zen" &&
            build == code &&
            name == version &&
            installed.isNotEmpty() &&
            installed == archive
}

internal fun nextUpdate(feed: JSONArray, current: Long): Update? {
    var best: Update? = null
    for (i in 0 until feed.length()) {
        val r = feed.optJSONObject(i) ?: continue
        if (r.optBoolean("draft", true)) continue
        val code =
            tag.matchEntire(r.optString("tag_name"))?.groupValues?.get(1)?.toLong() ?: continue
        if (code <= (best?.code ?: current)) continue
        val assets = r.optJSONArray("assets") ?: continue
        val asset =
            (0 until assets.length())
                .mapNotNull { assets.optJSONObject(it) }
                .singleOrNull { it.optString("name").endsWith(".apk") } ?: continue
        val version = apk.matchEntire(asset.optString("name"))?.groupValues?.get(1) ?: continue
        val size = asset.optLong("size")
        val digest = asset.optString("digest")
        if (size in 1..64L * 1024 * 1024 && sha.matches(digest))
            best = Update(code, version, size, digest.substringAfter(':'))
    }
    return best
}

private suspend fun fetch(address: String, limit: Long, out: OutputStream) {
    var url = URL(address)
    repeat(4) {
        check(
            url.protocol == "https" &&
                url.host in
                    setOf(
                        "api.github.com",
                        "github.com",
                        "release-assets.githubusercontent.com",
                        "objects.githubusercontent.com",
                    ) &&
                url.userInfo == null &&
                url.port in listOf(-1, 443)
        )
        val con = url.openConnection() as HttpsURLConnection
        try {
            con.instanceFollowRedirects = false
            con.connectTimeout = 10000
            con.readTimeout = 20000
            con.useCaches = false
            con.setRequestProperty("User-Agent", "Herdr-Zen-Android")
            if (con.responseCode in listOf(301, 302, 303, 307, 308)) {
                url = URL(url, checkNotNull(con.getHeaderField("Location")))
                return@repeat
            }
            check(con.responseCode == 200)
            con.inputStream.use { input ->
                var total = 0L
                val buf = ByteArray(32768)
                while (true) {
                    currentCoroutineContext().ensureActive()
                    val n = input.read(buf)
                    if (n < 0) break
                    total += n
                    check(total <= limit)
                    out.write(buf, 0, n)
                }
            }
            return
        } finally {
            con.disconnect()
        }
    }
    error("Too many redirects")
}

private fun PackageInfo.signers() =
    signingInfo?.apkContentsSigners?.map { it.toCharsString() }?.toSet().orEmpty()

class Updates(private val app: Application) : AndroidViewModel(app) {
    private val dir = File(app.cacheDir, "updates")
    private val file = File(dir, "update.apk")
    private val pm = app.packageManager
    private val installed =
        pm.getPackageInfo(app.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
    private val prefs = app.getSharedPreferences("updates", 0)
    var automatic by mutableStateOf(prefs.getBoolean("auto", true))
        private set

    var status by mutableStateOf("Check for updates")
        private set

    internal var ready by mutableStateOf<Update?>(null)
        private set

    var busy by mutableStateOf(false)
        private set

    var visible by mutableStateOf(false)
    private var last = 0L

    fun toggle() {
        automatic = !automatic
        prefs.edit().putBoolean("auto", automatic).apply()
        if (automatic) refresh(true)
    }

    private fun verified(u: Update): Boolean {
        if (file.length() != u.size) return false
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { stream ->
            val buf = ByteArray(32768)
            while (true) {
                val n = stream.read(buf)
                if (n < 0) break
                digest.update(buf, 0, n)
            }
        }
        if (digest.digest().joinToString("") { "%02x".format(it) } != u.hash) return false
        val info =
            pm.getPackageArchiveInfo(file.path, PackageManager.GET_SIGNING_CERTIFICATES)
                ?: return false
        return u.code > installed.longVersionCode &&
            u.matches(
                info.packageName,
                info.longVersionCode,
                info.versionName,
                installed.signers(),
                info.signers(),
            )
    }

    fun refresh(manual: Boolean = false) {
        if (busy) return
        val now = System.currentTimeMillis()
        if (!manual && (!automatic || now - last in 0 until 3600000L)) return
        last = now
        busy = true
        status = "Checking GitHub…"
        viewModelScope.launch {
            try {
                val u =
                    withContext(Dispatchers.IO) {
                        val out = ByteArrayOutputStream()
                        fetch(
                            "https://api.github.com/repos/$REPO/releases?per_page=30",
                            2_000_000,
                            out,
                        )
                        nextUpdate(JSONArray(out.toString("UTF-8")), installed.longVersionCode)
                    }
                if (u == null) {
                    ready = null
                    status = "Up to date"
                    withContext(Dispatchers.IO) { file.delete() }
                } else {
                    status = "Downloading ${u.version}…"
                    withContext(Dispatchers.IO) {
                        if (!verified(u)) {
                            dir.mkdirs()
                            file.delete()
                            try {
                                file.outputStream().use {
                                    fetch(
                                        "https://github.com/$REPO/releases/download/android-${u.code}/Herdr-Zen-${u.version}.apk",
                                        u.size,
                                        it,
                                    )
                                }
                                check(verified(u))
                            } catch (e: Exception) {
                                file.delete()
                                throw e
                            }
                        }
                    }
                    if (manual || ready != u) visible = true
                    ready = u
                    status = "Ready to install ${u.version}"
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                if (!file.exists()) ready = null
                status = "Update unavailable · tap to retry"
            } finally {
                busy = false
            }
        }
    }

    fun install() {
        val u = ready ?: return
        if (busy) return
        busy = true
        viewModelScope.launch {
            try {
                if (!pm.canRequestPackageInstalls()) {
                    status = "Allow installs, then tap Install again"
                    app.startActivity(
                        Intent(
                                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:${app.packageName}"),
                            )
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    )
                    return@launch
                }
                if (!withContext(Dispatchers.IO) { verified(u) }) {
                    ready = null
                    status = "Verification failed · tap to retry"
                    return@launch
                }
                val uri = FileProvider.getUriForFile(app, "${app.packageName}.updates", file)
                app.startActivity(
                    Intent(Intent.ACTION_VIEW)
                        .setDataAndType(uri, "application/vnd.android.package-archive")
                        .addFlags(
                            Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK
                        )
                )
                status = "Ready to install ${u.version}"
            } catch (_: Exception) {
                status = "Could not open installer"
            } finally {
                busy = false
            }
        }
    }
}

@Composable
fun UpdateBanner(updates: Updates) {
    val u = updates.ready ?: return
    if (!updates.visible) return
    Surface(color = colors.secondaryContainer) {
        Row(
            Modifier.fillMaxWidth().padding(start = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                "Update available · ${u.version}",
                Modifier.weight(1f),
                style = MaterialTheme.typography.bodyMedium,
            )
            TextButton(enabled = !updates.busy, onClick = { updates.install() }) { Text("Install") }
            IconButton(onClick = { updates.visible = false }) {
                Icon(Icons.Outlined.Close, "Not now")
            }
        }
    }
}
