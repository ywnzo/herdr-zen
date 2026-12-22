package dev.herdr.zen

import org.json.JSONArray
import org.json.JSONObject

data class Terminal(val address: String, val name: String, val agent: String, val state: String)

data class Project(
    val id: String,
    val name: String,
    val folder: String,
    val terminals: List<Terminal>,
)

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
        Project(
            p.getString("id"),
            p.getString("name"),
            p.optString("folder"),
            p.getJSONArray("terminals").rows {
                Terminal(
                    it.getString("address"),
                    it.optString("name"),
                    it.optString("agent"),
                    it.optString("state"),
                )
            },
        )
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
