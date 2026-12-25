package dev.herdr.zen

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject

internal fun terminalPrompt(screen: String, blocked: Boolean): String? {
    val tail = screen.trimEnd().lines().takeLast(22).joinToString("\n")
    if (
        !blocked &&
            !tail.contains("Enter select • Esc cancel") &&
            !tail.contains("Enter confirm • Esc cancel") &&
            !tail.contains("Enter to submit • Esc to cancel")
    )
        return null
    return (if (blocked) commandPrompt(screen) else null) ?: tail.trim().ifEmpty { null }
}

@Composable
internal fun Questions(
    prompt: JSONObject,
    destination: String,
    enabled: Boolean,
    close: () -> Unit,
    submit: (JSONObject) -> Unit,
) {
    val questions = prompt.getJSONArray("questions")
    val picks = remember { mutableStateMapOf<String, List<String>>() }
    val fields = remember { mutableStateMapOf<String, String>() }
    val answers = JSONObject()
    repeat(questions.length()) { i ->
        val q = questions.getJSONObject(i)
        val id = q.getString("id")
        val other = fields[id] ?: q.optString("prefill")
        val values = picks[id].orEmpty() + listOfNotNull(other.takeIf { it.isNotBlank() })
        if (values.isNotEmpty())
            answers.put(id, if (q.optBoolean("multiSelect")) JSONArray(values) else values.first())
    }
    AlertDialog(
        onDismissRequest = close,
        title = { Text("Answer agent") },
        text = {
            Column(
                Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(destination, style = MaterialTheme.typography.labelMedium)
                Text(prompt.getString("body"))
                repeat(questions.length()) { i ->
                    val q = questions.getJSONObject(i)
                    val id = q.getString("id")
                    val multi = q.optBoolean("multiSelect")
                    val options = q.getJSONArray("options")
                    val picked = picks[id].orEmpty()
                    if (i > 0) HorizontalDivider()
                    for (field in listOf("header", "question")) {
                        val label = q.optString(field)
                        if (label.isNotBlank()) Text(label)
                    }
                    if (multi)
                        Text("Select all that apply", style = MaterialTheme.typography.labelMedium)
                    repeat(options.length()) { j ->
                        val opt = options.getJSONObject(j)
                        val label = opt.getString("label")
                        val selected = label in picked
                        OutlinedButton(
                            onClick = {
                                if (!multi) fields[id] = ""
                                picks[id] =
                                    if (!multi) listOf(label)
                                    else if (selected) picked - label else picked + label
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            if (multi) Checkbox(selected, null) else RadioButton(selected, null)
                            Spacer(Modifier.width(10.dp))
                            Column(Modifier.weight(1f)) {
                                Text(label)
                                opt.optString("description")
                                    .takeIf { it.isNotBlank() }
                                    ?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                            }
                        }
                    }
                    if (q.optBoolean("allowOther"))
                        OutlinedTextField(
                            value = fields[id] ?: q.optString("prefill"),
                            onValueChange = {
                                if (!multi && it.isNotBlank()) picks.remove(id)
                                fields[id] = it
                            },
                            label = {
                                Text(
                                    q.optString("placeholder").ifBlank {
                                        if (options.length() > 0) "Other" else "Your answer"
                                    }
                                )
                            },
                            modifier = Modifier.fillMaxWidth(),
                            maxLines = 8,
                        )
                }
                if (!enabled) Text("This prompt is no longer available.")
                else if (answers.toString().toByteArray().size > 56000)
                    Text("Shorten your answers before sending.")
            }
        },
        confirmButton = {
            Button(
                onClick = { submit(answers) },
                enabled =
                    enabled &&
                        answers.length() == questions.length() &&
                        answers.toString().toByteArray().size <= 56000,
            ) {
                Text("Submit")
            }
        },
        dismissButton = { TextButton(onClick = close) { Text("Close") } },
    )
}
