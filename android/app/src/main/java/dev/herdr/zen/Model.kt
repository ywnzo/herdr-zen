package dev.herdr.zen

import org.json.JSONArray
import org.json.JSONObject

data class Terminal(
    val address: String,
    val name: String,
    val agent: String,
    val state: String,
    val chat: Boolean = false,
    val updated: Long = 0,
)

data class Project(
    val id: String,
    val name: String,
    val folder: String,
    val terminals: List<Terminal>,
)

val Terminal.isAgent
    get() =
        chat ||
            agent.lowercase() in
                setOf("pi", "codex", "claude", "claude_code", "claude-code", "claude code")
val Terminal.display
    get() =
        when (agent.lowercase()) {
            "claude",
            "claude_code",
            "claude-code",
            "claude code" -> "Claude Code"
            "pi" -> "Pi"
            "codex" -> "Codex"
            else -> agent.ifBlank { name }.ifBlank { "Terminal" }
        }
val Terminal.caption
    get() =
        display +
            " · " +
            when (state) {
                "done" -> "ready"
                "live",
                "" -> "connected"
                else -> state
            }

fun Project.preferred(previous: String? = null) =
    terminals.find { it.address == previous }
        ?: terminals.find { it.chat }
        ?: terminals.filter { it.isAgent }.maxByOrNull { it.updated }
        ?: terminals.firstOrNull()

data class ProjectRow(
    val title: String,
    val level: Int,
    val path: String,
    val count: Int,
    val project: Project? = null,
)

fun treeRows(projects: List<Project>, closed: Set<String>): List<ProjectRow> = buildList {
    val shown = mutableSetOf<String>()
    for (p in projects) {
        var prefix = ""
        val parts = p.folder.split('/').filter { it.isNotBlank() }.take(64)
        var hidden = false
        for ((level, name) in parts.withIndex()) {
            prefix = if (prefix == "") name else "$prefix/$name"
            if (shown.add(prefix)) {
                val path = prefix
                add(
                    ProjectRow(
                        name,
                        level,
                        path,
                        projects.count { it.folder == path || it.folder.startsWith("$path/") },
                    )
                )
            }
            if (prefix in closed) {
                hidden = true
                break
            }
        }
        if (!hidden) add(ProjectRow(p.name, parts.size, prefix, 0, p))
    }
}

data class Target(val machine: String, val project: String, val terminal: String) {
    fun request(op: String) =
        JSONObject().put("op", op).put("project", project).put("terminal", terminal)
}

data class Task(val line: Int, val text: String, val done: Boolean, val category: String = "")

data class Message(val kind: String, val text: String)

data class Snapshot(
    val screen: String = "",
    val branch: String = "",
    val cwd: String = "",
    val tasks: List<Task> = emptyList(),
    val revision: String = "",
    val files: List<String> = emptyList(),
    val changes: List<String> = emptyList(),
    val messages: List<Message> = emptyList(),
    val cursor: String = "",
    val session: String = "",
    val usage: List<String> = emptyList(),
    val categories: List<String> = emptyList(),
    val todoPath: String = "TODO.md",
)

fun panes(width: Int, left: Boolean, right: Boolean, zen: Boolean): Int =
    when {
        zen || width < 600 -> 1
        width >= 840 && left && right -> 3
        left || right -> 2
        else -> 1
    }

private fun <T> JSONArray?.rows(parse: (JSONObject) -> T): List<T> =
    if (this == null) emptyList() else List(length()) { parse(getJSONObject(it)) }

private fun JSONArray?.strings(): List<String> =
    if (this == null) emptyList() else List(length()) { getString(it) }

fun projects(data: JSONObject) =
    data.getJSONArray("projects").rows { p ->
        val terminals =
            p.getJSONArray("terminals").rows {
                Terminal(
                    it.getString("address"),
                    it.optString("name"),
                    it.optString("agent"),
                    it.optString("state"),
                    it.optBoolean("chat"),
                    it.optLong("updated"),
                )
            }
        val id = p.getString("id")
        val name =
            p.optString("name").trim().ifBlank {
                terminals.firstOrNull { it.name.isNotBlank() && it.name != it.address }?.name ?: id
            }
        Project(id, name, p.optString("folder"), terminals)
    }

fun snapshot(data: JSONObject) =
    Snapshot(
        data.optString("screen"),
        data.optString("branch"),
        data.optString("cwd"),
        data.optJSONArray("tasks").rows {
            Task(
                it.getInt("line"),
                it.getString("text"),
                it.getBoolean("done"),
                it.optString("category"),
            )
        },
        data.optString("revision"),
        data.optJSONArray("files").strings(),
        data.optJSONArray("changes").strings(),
        data.optJSONArray("messages").rows { Message(it.getString("kind"), it.getString("text")) },
        data.optString("cursor"),
        data.optString("session"),
        data.optJSONArray("usage").strings(),
        data.optJSONArray("categories").strings(),
        data.optString("todoPath", "TODO.md"),
    )

fun profileJson(h: Host) =
    JSONObject()
        .put("address", h.address)
        .put("user", h.user)
        .put("port", h.port)
        .put("fingerprint", h.fingerprint)

fun profile(j: JSONObject) =
    Host(j.getString("address"), j.getInt("port"), j.getString("user"), j.getString("fingerprint"))

val Host.id
    get() = "$user@$address:$port"

fun changeTasks(tasks: List<Task>, op: String, task: Task?, text: String): List<Task> =
    when (op) {
        "toggle" -> tasks.map { if (it == task) it.copy(done = !it.done) else it }
        "add" -> tasks + Task((tasks.maxOfOrNull { it.line } ?: 0) + 1, text, false)
        "edit" -> tasks.map { if (it == task) it.copy(text = text) else it }
        "delete" -> tasks.filterNot { it == task }
        "move" ->
            tasks.toMutableList().apply {
                val i = indexOf(task)
                val j = indexOfFirst { it.line.toString() == text }
                if (i >= 0 && j >= 0) java.util.Collections.swap(this, i, j)
            }
        else -> tasks
    }
