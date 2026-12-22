package dev.herdr.zen

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ProductTest {
    @Test
    fun profilesStoreOnlyConnectionMetadata() {
        val h = Host("box", 22, "user", "SHA256:abc")
        val saved = profileJson(h)
        assertEquals(setOf("address", "port", "user", "fingerprint"), saved.keySet())
        assertEquals(h, profile(saved))
    }

    @Test
    fun parseHistoryCursorAndSession() {
        val snap =
            snapshot(
                JSONObject(
                    """{"cursor":"previous","session":"abc","usage":["Codex 5h · 70% left"]}"""
                )
            )
        assertEquals("previous", snap.cursor)
        assertEquals("abc", snap.session)
        assertEquals("Codex 5h · 70% left", snap.usage.single())
    }

    @Test
    fun demoTasksRetainStableIdentity() {
        val tasks = listOf(Task(5, "A", false), Task(8, "B", true))
        val swapped = changeTasks(tasks, "move", tasks.first(), "8")
        assertEquals(tasks.reversed(), swapped)
        assertEquals("C", changeTasks(swapped, "edit", tasks.first(), "C").last().text)
        assertEquals(listOf(tasks.last()), changeTasks(swapped, "delete", tasks.first(), ""))
    }
}
