package dev.herdr.zen

import android.app.*
import android.content.*
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import java.lang.ref.WeakReference
import kotlinx.coroutines.*

internal fun retrySeconds(count: Int) = minOf(60, 4 shl count.coerceIn(0, 4))

internal fun finished(before: Terminal?, now: Terminal) =
    before?.state == "working" &&
        before.address == now.address &&
        before.agent == now.agent &&
        now.agent.isNotBlank() &&
        now.state in setOf("ready", "idle", "unread", "done")

@Composable
fun WatchButton(vm: Workspace) {
    val context = LocalContext.current
    fun start() {
        if (vm.demo) return
        if (
            context.getSystemService(NotificationManager::class.java)?.areNotificationsEnabled() !=
                true
        ) {
            vm.error = "Enable notifications in Android settings first"
            return
        }
        try {
            WatchService.owner = WeakReference(vm)
            vm.watching = true
            context.startForegroundService(Intent(context, WatchService::class.java))
        } catch (_: Exception) {
            vm.stopWatching()
            vm.error = "Android could not start monitoring"
        }
    }
    val permission =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
            if (it) start() else vm.error = "Notification permission denied"
        }
    TextButton(
        onClick = {
            if (vm.watching) vm.stopWatching()
            else if (Build.VERSION.SDK_INT >= 33)
                permission.launch(android.Manifest.permission.POST_NOTIFICATIONS)
            else start()
        }
    ) {
        Text(if (vm.watching) "Stop agent notifications" else "Watch agents for 2 hours")
    }
}

class WatchService : Service() {
    companion object {
        var owner: WeakReference<Workspace>? = null
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var job: Job? = null

    override fun onBind(intent: Intent?) = null

    private val manager
        get() = requireNotNull(getSystemService(NotificationManager::class.java))

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == "stop") {
            stopSelf()
            return START_NOT_STICKY
        }
        manager.createNotificationChannel(
            NotificationChannel("watch", "Monitoring", NotificationManager.IMPORTANCE_LOW)
        )
        manager.createNotificationChannel(
            NotificationChannel("finish", "Agent updates", NotificationManager.IMPORTANCE_DEFAULT)
        )
        val open =
            PendingIntent.getActivity(
                this,
                0,
                Intent(this, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
                PendingIntent.FLAG_IMMUTABLE,
            )
        val stop =
            PendingIntent.getService(
                this,
                0,
                Intent(this, WatchService::class.java).setAction("stop"),
                PendingIntent.FLAG_IMMUTABLE,
            )
        fun note(channel: String, title: String) =
            Notification.Builder(this, channel)
                .setSmallIcon(R.drawable.garden)
                .setContentTitle(title)
                .setContentIntent(open)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
        startForeground(
            61,
            note("watch", "Watching Herdr agents")
                .setOngoing(true)
                .addAction(Notification.Action.Builder(null, "Stop", stop).build())
                .build(),
        )
        job?.cancel()
        job =
            scope.launch {
                val previous = mutableMapOf<String, Map<Pair<String, String>, Terminal>>()
                withTimeoutOrNull(7200000L) {
                    while (isActive) {
                        val vm = owner?.get()?.takeIf { it.watching } ?: break
                        vm.monitor(previous) {
                            runCatching {
                                manager.notify(
                                    62,
                                    note("finish", "An agent finished working")
                                        .setAutoCancel(true)
                                        .build(),
                                )
                            }
                        }
                        delay(15000)
                    }
                }
                stopSelf(startId)
            }
        return START_NOT_STICKY
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        stopSelf()
    }

    override fun onDestroy() {
        scope.cancel()
        owner?.get()?.watching = false
        owner = null
        super.onDestroy()
    }
}
