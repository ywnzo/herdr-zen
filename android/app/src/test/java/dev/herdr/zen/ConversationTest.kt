package dev.herdr.zen

import org.junit.Assert.*
import org.junit.Test

class ConversationTest {
    @Test
    fun latestEvenWhenReopeningHistory() {
        assertEquals(21, chatScroll(true, true, 20, 20, true, false))
        assertEquals(20, chatScroll(true, false, 20, 20, false, false))
        assertEquals(10, chatScroll(false, true, 10, 20, true, false))
        assertNull(chatScroll(false, false, 10, 12, true, false))
        assertEquals(13, chatScroll(false, false, 10, 12, true, true))
    }

    @Test
    fun filesTravelTogetherOnlyOnSend() {
        val a = Attachment("a", byteArrayOf(1), "txt", null, "hash")
        assertEquals(
            "[File available at: /a]\n[File available at: /b]\n\nlook",
            attachmentText("look", listOf("/a", "/b")),
        )
        assertEquals("look", attachmentText("look", emptyList()))
        assertTrue(canAdd(listOf(a), a))
        assertFalse(canAdd(List(5) { a }, a))
    }
}
