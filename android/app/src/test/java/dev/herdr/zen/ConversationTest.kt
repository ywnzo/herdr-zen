package dev.herdr.zen

import org.junit.Assert.*
import org.junit.Test

class ConversationTest {
    @Test
    fun fullCommandPreservesLongLinesAndExposesHiddenControls() {
        val command = "echo " + "x".repeat(9000) + "\nsecond\tline"
        assertEquals(command + "\\u202eend", visibleCommand(command + "\u202eend"))
    }

    @Test
    fun liveClarificationPreview() {
        val question = "Which language?\n→ Kotlin\n  Java\n↑↓ navigate • Enter select • Esc cancel"
        assertTrue(terminalPrompt(question, false)!!.contains("Which language?"))
        assertNull(terminalPrompt("regular output", false))
        assertEquals("Approve edit?", terminalPrompt("Approve edit?", true))
    }

    @Test
    fun onlyExtractLiveCommandPrompt() {
        val screen =
            "private history\n⚠️ Dangerous command:\n\n  echo test\n  second line\n\nAllow?\n\n→ Yes\n  No\n\n↑↓ navigate  enter select"
        assertEquals(
            "⚠️ Dangerous command:\n\n  echo test\n  second line\n\nAllow?",
            commandPrompt(screen),
        )
        assertNull(commandPrompt(screen.substringBefore("Allow?")))
        assertNull(commandPrompt("other output"))
    }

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
