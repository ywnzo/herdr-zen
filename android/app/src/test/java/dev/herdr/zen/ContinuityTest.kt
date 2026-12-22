package dev.herdr.zen

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ContinuityTest {
    @Test
    fun backoffIsBounded() {
        assertEquals(listOf(4, 8, 16, 32, 60, 60), (0..5).map(::retrySeconds))
    }

    @Test
    fun alertOnCompletionOnly() {
        val t = Terminal("t1", "Agent", "pi", "working")
        assertFalse(finished(null, t.copy(state = "idle")))
        assertTrue(finished(t, t.copy(state = "ready")))
        assertTrue(finished(t, t.copy(state = "idle")))
        assertFalse(finished(t, t.copy(state = "ready", address = "t2")))
        assertFalse(finished(t, t.copy(state = "ready", agent = "shell")))
        assertFalse(finished(t, t))
    }

    @Test
    fun privateCacheRejectsSwapsAndTampering() {
        val key = ByteArray(32) { it.toByte() }
        val a = seal(key, "one", "messages".toByteArray())
        assertEquals("messages", String(unseal(key, "one", a)))
        assertThrows(Exception::class.java) { unseal(key, "two", a) }
        a[16] = (66 xor a[16].toInt()).toByte()
        assertThrows(Exception::class.java) { unseal(key, "one", a) }
    }

    @Test
    fun customListAndCategory() {
        val data =
            snapshot(
                JSONObject(
                    """{"todoPath":"a/TODO.md","categories":["Fix"],"tasks":[{"text":"Hi","line":0,"done":false,"category":"Fix"}]}"""
                )
            )
        assertEquals("a/TODO.md", data.todoPath)
        assertEquals("Fix", data.categories.single())
        assertEquals("Fix", data.tasks.single().category)
    }
}
