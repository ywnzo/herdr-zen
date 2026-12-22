package dev.herdr.zen

import android.app.Application
import androidx.compose.runtime.*
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject

private val samples =
    listOf("Herdr Zen", "Field journal", "Dotfiles", "Northwind", "Atlas API", "Archive")

private fun demoProjects(offset: Int) =
    samples.drop(offset).take(3).mapIndexed { i, name ->
        val agent = listOf("Pi", "Claude Code", "Codex")[i]
        Project(
            name,
            name,
            if (offset == 0) "Development" else "Servers",
            listOf(Terminal("t$i", agent, agent, listOf("ready", "working", "idle")[i])),
        )
    }

private fun example(target: Target) =
    Snapshot(
        screen =
            "${target.project}   main\n$ git status --short\n M src/main.kt\n M tests/Layout.kt\n\n$ ./gradlew test\nBUILD SUCCESSFUL\n$",
        branch = "main",
        cwd = "~/projects/${target.project}",
        revision = "demo",
        files = listOf("src/main.kt", "tests/Layout.kt", "TODO.md"),
        changes = listOf("M src/main.kt", "M tests/Layout.kt"),
        tasks =
            listOf(
                    "Check spacing on small screens",
                    "Test switching with a split open",
                    "Verify SSH reconnect",
                    "Polish the Paper theme",
                    "Review app icons",
                    "Map the main screens",
                )
                .mapIndexed { i, t -> Task(i, t, i == 5) },
        messages =
            listOf(
                Message("user", "Can you check the mobile layout on small screens?"),
                Message(
                    "assistant",
                    "I found two issues at 360 dp. The project name wrapped into the toolbar, and the keyboard covered the last task.",
                ),
                Message("tools", "git status --short\n./gradlew test"),
                Message(
                    "assistant",
                    "Both are fixed. The toolbar now keeps the controls visible, and the task list scrolls above the keyboard.",
                ),
            ),
    )

enum class Page {
    Projects,
    Chat,
    Terminal,
    Todo,
    Status,
    Files,
    Changes,
}

class Workspace(app: Application) : AndroidViewModel(app) {
    private val prefs = app.getSharedPreferences("workspace", 0)
    val hosts = mutableStateMapOf<String, Host>()

    init {
        prefs.all
            .filterKeys { it.startsWith("host:") }
            .values
            .forEach { raw ->
                runCatching { profile(JSONObject(raw as String)) }
                    .getOrNull()
                    ?.let { hosts[it.id] = it }
            }
    }

    fun forget(h: Host) {
        prefs.edit().remove("host:" + h.id).apply()
        hosts.remove(h.id)
    }

    var split by mutableStateOf<Target?>(null)
    var readingEarlier by mutableStateOf(false)

    fun connection(t: Target) = connections[t.machine]

    suspend fun call(target: Target, request: JSONObject): JSONObject {
        val ssh = connections[target.machine] ?: error("Reconnect to this machine")
        request.put("project", target.project).put("terminal", target.terminal)
        val result = withContext(Dispatchers.IO) { ssh.request(request) }
        check(ssh === connections[target.machine]) { "Connection changed" }
        return result
    }

    fun earlier() {
        if (busy || data.cursor.isEmpty()) return
        val selected = target
        val current = data
        busy = true
        viewModelScope.launch {
            try {
                val past =
                    snapshot(
                        call(selected, selected.request("history").put("cursor", current.cursor))
                    )
                if (selected == target && current.session == data.session) {
                    check(past.session == current.session) { "Conversation changed" }
                    readingEarlier = true
                    data =
                        data.copy(messages = past.messages + current.messages, cursor = past.cursor)
                }
            } catch (e: Exception) {
                error = e.message
            } finally {
                busy = false
            }
        }
    }

    private val connections = mutableStateMapOf<String, Ssh>()
    private val pins = mutableMapOf<String, String>()
    private val gate = Mutex()
    private val examples = mutableMapOf<Target, Snapshot>()
    val machines = mutableStateMapOf("Studio" to demoProjects(0), "Workshop" to demoProjects(3))
    val drafts = mutableStateMapOf<Pair<Target, Page>, String>()
    val folded = mutableStateMapOf<Pair<String, String>, Boolean>()
    var target by mutableStateOf(Target("Studio", samples.first(), "t0"))
        private set

    var data by mutableStateOf(example(target))
        private set

    var demo by mutableStateOf(true)
        private set

    var busy by mutableStateOf(false)
        private set

    var connecting by mutableStateOf(false)
    var error by mutableStateOf<String?>(null)
    var page by mutableStateOf(Page.Projects)
    var panel by mutableStateOf(Page.Todo)
    var zen by mutableStateOf(false)
    var sidebar by mutableStateOf(true)
    var right by mutableStateOf<Boolean?>(null)
    var paper by mutableStateOf(prefs.getBoolean("paper", false))

    fun theme() {
        paper = !paper
        prefs.edit().putBoolean("paper", paper).apply()
    }

    val project
        get() = machines[target.machine]?.firstOrNull { it.id == target.project }

    val terminal
        get() = project?.terminals?.firstOrNull { it.address == target.terminal }

    fun select(machine: String, p: Project, t: Terminal) {
        val next = Target(machine, p.id, t.address)
        if (next != target) {
            readingEarlier = false
            if (split == next) split = null
            target = next
            data = if (demo) examples.getOrPut(next) { example(next) } else Snapshot()
        }
        error = null
        page = Page.Chat
        if (!demo) refresh()
    }

    fun connect(host: Host, password: String, key: ByteArray?, save: Boolean) {
        if (busy) return
        val id = host.id
        val pin = host.fingerprint.trim().trimEnd('=')
        if ((pins[id] ?: hosts[id]?.fingerprint)?.let { it != pin } == true) {
            key?.fill(0)
            error =
                "Host fingerprint changed. Verify the key and disconnect and forget the saved profile first."
            return
        }
        busy = true
        error = null
        viewModelScope.launch {
            val ssh = Ssh()
            try {
                val list =
                    withContext(Dispatchers.IO) {
                        ssh.connect(host, password, key)
                        projects(ssh.request(JSONObject().put("op", "list")))
                    }
                val first =
                    list.firstOrNull { it.terminals.isNotEmpty() }
                        ?: error(
                            "No live terminal projects. Open a terminal in Herdr on this host."
                        )
                if (demo) {
                    machines.clear()
                    drafts.clear()
                    folded.clear()
                    demo = false
                }
                if (save) {
                    val saved = host.copy(fingerprint = pin)
                    hosts[id] = saved
                    prefs.edit().putString("host:" + id, profileJson(saved).toString()).apply()
                }
                pins[id] = pin
                readingEarlier = false
                connections.put(id, ssh)?.close()
                data = Snapshot()
                machines[id] = list
                connecting = false
                select(id, first, first.terminals.first())
                page = Page.Projects
            } catch (e: Exception) {
                ssh.close()
                error = e.message ?: "Unable to connect"
            } finally {
                key?.fill(0)
                busy = false
            }
        }
    }

    fun disconnect() {
        connections.values.forEach { it.close() }
        connections.clear()
        pins.clear()
        split = null
        readingEarlier = false
        machines.clear()
        folded.clear()
        drafts.clear()
        examples.clear()
        machines["Studio"] = demoProjects(0)
        machines["Workshop"] = demoProjects(3)
        demo = true
        target = Target("Studio", samples.first(), "t0")
        data = example(target)
        error = null
        page = Page.Projects
        zen = false
        right = null
        sidebar = true
    }

    fun refresh(relist: Boolean = false) {
        if (!relist && gate.isLocked) return
        val selected = target
        val ssh = connections[selected.machine] ?: return
        viewModelScope.launch {
            gate.withLock {
                if (selected != target || ssh !== connections[selected.machine]) return@withLock
                try {
                    if (relist) {
                        val list =
                            withContext(Dispatchers.IO) {
                                projects(ssh.request(JSONObject().put("op", "list")))
                            }
                        if (ssh !== connections[selected.machine]) return@withLock
                        machines[selected.machine] = list
                    }
                    val latest =
                        withContext(Dispatchers.IO) {
                            snapshot(ssh.request(selected.request("read")))
                        }
                    if (selected == target && ssh === connections[selected.machine]) {
                        if (readingEarlier && latest.session == data.session) {
                            data = latest.copy(messages = data.messages, cursor = data.cursor)
                        } else {
                            readingEarlier = false
                            data = latest
                        }
                        error = null
                    }
                } catch (e: Exception) {
                    if (selected == target && ssh === connections[selected.machine])
                        error = e.message ?: "Refresh failed"
                }
            }
        }
    }

    fun change(op: String, text: String = "", task: Task? = null, source: Page = page) {
        if (busy) return
        val selected = target
        if (demo) {
            data =
                when (op) {
                    "toggle",
                    "add",
                    "edit",
                    "delete",
                    "move" -> data.copy(tasks = changeTasks(data.tasks, op, task, text))
                    else ->
                        data.copy(
                            messages = data.messages + Message("user", text),
                            screen = data.screen + " $text\nDemo · nothing executed\n$",
                        )
                }
            examples[selected] = data
            if (task == null) drafts.remove(selected to source)
            return
        }
        val ssh = connections[selected.machine] ?: return
        val request = selected.request(op).put("revision", data.revision)
        if (task != null) request.put("line", task.line)
        request.put("text", text)
        if (op == "send") request.put("session", data.session)
        busy = true
        viewModelScope.launch {
            try {
                gate.withLock {
                    withContext(Dispatchers.IO) { check(ssh.request(request).getBoolean("ok")) }
                    if (task == null && drafts[selected to source] == text)
                        drafts.remove(selected to source)
                }
                if (selected == target) refresh(true)
            } catch (e: Exception) {
                error =
                    "${selected.terminal}: ${e.message ?: "Request failed"}. Refresh before retrying."
            } finally {
                busy = false
            }
        }
    }

    override fun onCleared() {
        connections.values.forEach { it.close() }
    }
}
