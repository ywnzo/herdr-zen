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

data class Task(val line: Int, val text: String, val done: Boolean)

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
            Task(it.getInt("line"), it.getString("text"), it.getBoolean("done"))
        },
        data.optString("revision"),
        data.optJSONArray("files").strings(),
        data.optJSONArray("changes").strings(),
        data.optJSONArray("messages").rows { Message(it.getString("kind"), it.getString("text")) },
    )
