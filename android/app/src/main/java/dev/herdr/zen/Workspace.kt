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
        usage =
            listOf(
                "Codex 5h · 82% left",
                "Claude 7d · 64% left",
                "Antigravity Gemini 5h · 80% left",
                "Antigravity Claude/GPT 7d · 46% left",
            ),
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

internal fun resumeHosts(hosts: Collection<Host>, active: Set<String>) =
    hosts.filter { it.id in active && it.fingerprint.isNotBlank() }.sortedBy { it.id }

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

    private val logins = mutableMapOf<String, Login>()
    private val disabled = mutableSetOf<String>()
    private val repairs = mutableSetOf<Ssh>()
    private val retries = mutableMapOf<String, Pair<Int, Long>>()
    var foreground = false
    var watching by mutableStateOf(false)

    private fun pathKey(t: Target) =
        "todo:" + org.json.JSONArray(listOf(t.machine, pins[t.machine], t.project))

    private fun path(t: Target) = prefs.getString(pathKey(t), "TODO.md") ?: "TODO.md"

    fun todoPath(path: String) {
        if (busy || demo) return
        prefs.edit().putString(pathKey(target), path).apply()
        data =
            data.copy(todoPath = path, tasks = emptyList(), revision = "", categories = emptyList())
        refresh(true)
    }

    suspend fun manage(machine: String, request: JSONObject): JSONObject {
        val ssh = connections[machine] ?: error("Reconnect first")
        val response = withContext(Dispatchers.IO) { ssh.request(request.put("op", "manage")) }
        check(ssh === connections[machine])
        return response
    }

    private fun replaceList(machine: String, list: List<Project>) {
        machines[machine] = list
        fun valid(t: Target) =
            list.any { p -> p.id == t.project && p.terminals.any { it.address == t.terminal } }
        split?.let { if (it.machine == machine && !valid(it)) split = null }
        if (target.machine == machine && !valid(target)) {
            val first = list.firstOrNull { it.terminals.isNotEmpty() }
            target = Target(machine, first?.id.orEmpty(), first?.preferred()?.address.orEmpty())
            data = Snapshot()
            readingEarlier = false
            page = Page.Projects
            zen = false
        }
    }

    private suspend fun list(ssh: Ssh) =
        withContext(Dispatchers.IO) { projects(ssh.request(JSONObject().put("op", "list"))) }

    fun reload(machine: String) {
        val ssh = connections[machine] ?: return
        viewModelScope.launch {
            try {
                gate.withLock {
                    val entries = list(ssh)
                    if (ssh === connections[machine]) replaceList(machine, entries)
                }
                if (target.machine == machine) refresh(true)
            } catch (_: Exception) {
                if (ssh === connections[machine]) error = "Refresh projects to check the result"
            }
        }
    }

    fun tick(relist: Boolean) {
        if (demo || connecting || busy) return
        connections.toMap().forEach { (machine, ssh) -> if (!ssh.connected) repair(machine, ssh) }
        if (error != null || connections[target.machine]?.connected != true) return
        if (
            !relist &&
                terminal?.isAgent == true &&
                !readingEarlier &&
                data.session.isNotBlank() &&
                (page == Page.Chat || page == Page.Projects)
        ) {
            if (gate.isLocked) return
            val selected = target
            viewModelScope.launch {
                gate.withLock {
                    if (selected != target || readingEarlier) return@withLock
                    try {
                        val reply = call(selected, selected.request("history"))
                        val latest = snapshot(reply)
                        if (selected != target || readingEarlier) return@withLock
                        if (latest.session != data.session) {
                            data = Snapshot()
                            refresh(true)
                            return@withLock
                        }
                        val state = reply.optString("state")
                        if (state.isNotBlank() && state != terminal?.state) {
                            machines[selected.machine] =
                                machines[selected.machine].orEmpty().map { p ->
                                    if (p.id != selected.project) p
                                    else
                                        p.copy(
                                            terminals =
                                                p.terminals.map {
                                                    if (it.address == selected.terminal)
                                                        it.copy(state = state)
                                                    else it
                                                }
                                        )
                                }
                        }
                        val next = data.copy(messages = latest.messages, cursor = latest.cursor)
                        cache(selected, next)
                        if (selected == target && !readingEarlier && next.session == data.session)
                            data =
                                data.copy(
                                    messages = next.messages,
                                    cursor = next.cursor,
                                    screen =
                                        if (reply.has("screen")) latest.screen
                                        else if (state == "blocked") data.screen else "",
                                )
                    } catch (_: Exception) {
                        if (selected == target) refresh(true)
                    }
                }
            }
        } else refresh(relist)
    }

    private fun repair(machine: String, old: Ssh) {
        val login = logins[machine] ?: return
        val (count, at) = retries[machine] ?: (0 to 0L)
        if (count >= 6) {
            if (machine == target.machine)
                error = "Reconnect from Machines to verify your SSH login"
            return
        }
        if (android.os.SystemClock.elapsedRealtime() < at || !repairs.add(old)) return
        viewModelScope.launch {
            val next = Ssh()
            try {
                withContext(Dispatchers.IO) { next.connect(login.host, login.password, login.key) }
                val entries = list(next)
                if (connections[machine] !== old) return@launch
                connections[machine] = next
                old.close()
                retries.remove(machine)
                replaceList(machine, entries)
                if (target.machine == machine) {
                    error = null
                    refresh(true)
                }
            } catch (_: Exception) {
                if (connections[machine] === old) {
                    retries[machine] =
                        (count + 1) to
                            (android.os.SystemClock.elapsedRealtime() + 1000L * retrySeconds(count))
                    if (target.machine == machine)
                        error = "SSH interrupted · reconnecting without resending changes"
                }
            } finally {
                repairs.remove(old)
                if (connections[machine] !== next) next.close()
            }
        }
    }

    suspend fun monitor(
        previous: MutableMap<String, Map<Pair<String, String>, Terminal>>,
        alert: () -> Unit,
    ) {
        for ((machine, ssh) in connections.toMap()) {
            if (!ssh.connected) {
                repair(machine, ssh)
                continue
            }
            val entries = runCatching { list(ssh) }.getOrNull() ?: continue
            if (ssh !== connections[machine] || !watching) continue
            val current =
                entries.flatMap { p -> p.terminals.map { (p.id to it.address) to it } }.toMap()
            val old = previous.put(machine, current)
            if (!foreground && current.any { (id, t) -> finished(old?.get(id), t) }) alert()
        }
    }

    fun stopWatching() {
        if (watching)
            getApplication<Application>()
                .stopService(android.content.Intent(getApplication(), WatchService::class.java))
        watching = false
        if (WatchService.owner?.get() === this) WatchService.owner = null
    }

    private suspend fun cache(t: Target, latest: Snapshot) {
        val login = logins[t.machine] ?: return
        val archive = login.archive ?: return
        if (t.machine in disabled || latest.messages.isEmpty() || latest.messages == data.messages)
            return
        val record =
            runCatching {
                    withContext(Dispatchers.IO) {
                        Vault(getApplication(), login.host).record(archive, t, latest)
                    }
                }
                .getOrNull()
        if (login === logins[t.machine] && t.machine !in disabled) record?.invoke()
    }

    private fun clearLogins() {
        stopWatching()
        logins.values.forEach { it.clear() }
        logins.clear()
        retries.clear()
    }

    fun forget(h: Host) {
        Vault(getApplication(), h).forget()
        disabled.add(h.id)
        prefs.edit().remove("resume:" + h.id).remove("host:" + h.id).apply()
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
    internal val attachments = mutableStateMapOf<Pair<Target, String>, List<PendingFile>>()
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

    private val lastTerminal = mutableStateMapOf<Pair<String, String>, String>()

    fun preferred(machine: String, p: Project) = p.preferred(lastTerminal[machine to p.id])

    fun select(machine: String, p: Project, t: Terminal) {
        lastTerminal[machine to p.id] = t.address
        val next = Target(machine, p.id, t.address)
        if (next != target) {
            readingEarlier = false
            if (split == next) split = null
            target = next
            data = if (demo) examples.getOrPut(next) { example(next) } else Snapshot()
        }
        error = null
        page = if (!demo && !t.isAgent) Page.Terminal else Page.Chat
        if (!demo) refresh(true)
    }

    fun trustedKey(host: Host) = knownPin(host, hosts.values + logins.values.map { it.host })

    private var startup = true

    private fun activeHosts() =
        prefs.all
            .filter { it.key.startsWith("resume:") && it.value == true }
            .keys
            .map { it.removePrefix("resume:") }
            .toSet()

    fun resumeConnections() {
        if (!startup) return
        startup = false
        val pending = resumeHosts(hosts.values, activeHosts())
        if (pending.isEmpty() || busy || !demo) return
        busy = true
        viewModelScope.launch {
            val failed = mutableListOf<String>()
            try {
                for (h in pending) {
                    try {
                        val app = getApplication<Application>()
                        val vault = Vault(app, h)
                        check(vault.automatic && trustedKey(h) == h.fingerprint)
                        establish(vault.unlock(app), true, null, false, true, true)
                        if (h.id !in logins) failed.add(h.id)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        failed.add(h.id)
                    }
                }
                if (failed.isNotEmpty()) {
                    error =
                        "Could not reconnect: " +
                            failed.joinToString() +
                            ". Check network or sign in again."
                    connecting = true
                }
            } finally {
                busy = false
            }
        }
    }

    fun connect(
        login: Login,
        save: Boolean,
        blob: String? = null,
        install: Boolean = false,
        auto: Boolean = false,
    ) {
        if (busy) {
            login.clear()
            return
        }
        busy = true
        viewModelScope.launch {
            try {
                establish(login, save, blob, install, auto, false)
            } finally {
                busy = false
            }
        }
    }

    private suspend fun establish(
        login: Login,
        save: Boolean,
        blob: String?,
        install: Boolean,
        auto: Boolean,
        resuming: Boolean,
    ) {
        val host = login.host
        val id = host.id
        val pin = host.fingerprint.trim().trimEnd('=')
        if ((pins[id] ?: hosts[id]?.fingerprint)?.let { it != pin } == true) {
            login.clear()
            error =
                "Host fingerprint changed. Verify the key and disconnect and forget the saved profile first."
            return
        }
        error = null
        val ssh = Ssh()
        try {
            val list =
                withContext(Dispatchers.IO) {
                    ssh.connect(host, login.password, login.key)
                    if (install) ssh.install(getApplication())
                    projects(ssh.request(JSONObject().put("op", "list")))
                }
            val first = list.firstOrNull { it.terminals.isNotEmpty() }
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
            val vault = Vault(getApplication(), host)
            if (blob != null) vault.commit(blob, auto)
            if (!resuming) {
                val resume = save && vault.automatic && auto
                prefs.edit().putBoolean("resume:" + id, resume).apply()
            }
            disabled.remove(id)
            retries.remove(id)
            logins.put(id, login)?.clear()
            pins[id] = pin
            readingEarlier = false
            connections.put(id, ssh)?.close()
            machines[id] = list
            if (resuming && target.machine in connections && target.machine != id) return
            data = Snapshot()
            connecting = false
            if (first != null) select(id, first, requireNotNull(preferred(id, first)))
            else target = Target(id, "", "")
            page = Page.Projects
        } catch (e: Exception) {
            ssh.close()
            error =
                if (e is java.io.IOException || e is IllegalArgumentException)
                    e.message ?: "Unable to connect"
                else "SSH failed. Check the login, network and host fingerprint."
        } finally {
            if (logins[id] !== login) login.clear()
        }
    }

    fun disconnect() {
        prefs.edit().apply { activeHosts().forEach { remove("resume:" + it) } }.apply()
        clearLogins()
        connections.values.forEach { it.close() }
        connections.clear()
        pins.clear()
        lastTerminal.clear()
        split = null
        readingEarlier = false
        machines.clear()
        folded.clear()
        attachments.clear()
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
        if (!relist && (gate.isLocked || target.terminal.isEmpty())) return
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
                        replaceList(selected.machine, list)
                        if (target != selected || selected.terminal.isEmpty()) return@withLock
                    }
                    if (selected.terminal.isEmpty()) return@withLock
                    val todo = path(selected)
                    val latest =
                        withContext(Dispatchers.IO) {
                            snapshot(ssh.request(selected.request("read").put("todoPath", todo)))
                        }
                    if (ssh === connections[selected.machine]) cache(selected, latest)
                    if (
                        selected == target &&
                            ssh === connections[selected.machine] &&
                            todo == path(selected)
                    ) {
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
        if (op == "stop" && terminal?.canStop(if (demo) "demo" else data.session) != true) return
        if (demo) {
            if (op == "stop") {
                machines[selected.machine] =
                    machines[selected.machine].orEmpty().map { p ->
                        if (p.id != selected.project) p
                        else
                            p.copy(
                                terminals =
                                    p.terminals.map {
                                        if (it.address == selected.terminal) it.copy(state = "idle")
                                        else it
                                    }
                            )
                    }
                return
            }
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
        val request =
            selected.request(op).put("revision", data.revision).put("todoPath", data.todoPath)
        if (task != null) request.put("line", task.line)
        request.put("text", text)
        if (op == "send" || op == "stop") {
            if (data.session.isBlank() || terminal?.isAgent != true) return
            request.put("session", data.session)
        }
        busy = true
        viewModelScope.launch {
            try {
                gate.withLock {
                    if (
                        op == "stop" &&
                            (selected != target ||
                                ssh !== connections[selected.machine] ||
                                data.session != request.getString("session") ||
                                terminal?.state != "working")
                    )
                        return@launch
                    val files =
                        if (op == "send")
                            attachments[selected to request.getString("session")].orEmpty()
                        else emptyList()
                    if (files.isEmpty())
                        withContext(Dispatchers.IO) { check(ssh.request(request).getBoolean("ok")) }
                    else {
                        val session = request.getString("session")
                        sendFiles(selected, session, files, text)
                        attachments.remove(selected to session)
                    }
                    if (op != "stop" && task == null && drafts[selected to source] == text)
                        drafts.remove(selected to source)
                }
                if (selected == target) refresh(true)
            } catch (e: Exception) {
                error = "${e.message ?: "Request failed"}. Refresh before retrying."
            } finally {
                busy = false
            }
        }
    }

    override fun onCleared() {
        clearLogins()
        connections.values.forEach { it.close() }
    }
}
