package dev.herdr.zen

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ProjectTest {
    @Test
    fun stopNeedsAnActiveVerifiedAgent() {
        val t = Terminal("t1", "Pi", "pi", "working")
        assertTrue(t.canStop("verified"))
        assertFalse(t.canStop(""))
        assertFalse(t.copy(state = "idle").canStop("verified"))
        assertFalse(t.copy(agent = "bash", name = "shell").canStop("verified"))
    }

    @Test
    fun swipePagesKeepInteractiveTerminalAndFileEditorSeparate() {
        assertEquals(listOf(Page.Projects, Page.Chat, Page.Todo, Page.Status), swipePages)
        assertFalse(Page.Terminal in swipePages)
        assertFalse(Page.Files in swipePages)
    }

    @Test
    fun quotaLabelsUseRemainingNotConsumed() {
        assertEquals(QuotaReading("Codex 5h", 83), quotaReading("Codex 5h · 83% left"))
        assertEquals(QuotaReading("Claude 7d", 0), quotaReading("Claude 7d · 0% left"))
        assertNull(quotaReading("Unknown"))
        assertNull(quotaReading("Codex 5h · 104% left"))
    }

    @Test
    fun toolStatusUsesIndividualCalls() {
        val m =
            snapshot(
                    JSONObject(
                        """{"messages":[{"kind":"tools","text":"read, bash","states":["done","running"]}]}"""
                    )
                )
                .messages
                .single()
        assertEquals(listOf("read", "bash"), m.calls)
        assertEquals("2 tools · 1 running", m.summary)
        assertEquals("2 tools · 1 failed", m.copy(states = listOf("done", "error")).summary)
        assertEquals("2 tools · done", m.copy(states = listOf("done", "done")).summary)
        assertEquals("2 tools called", m.copy(states = emptyList()).summary)
    }

    @Test
    fun sessionNamesHideAddressesAndDisambiguateDuplicates() {
        val a = Terminal("t8p", "t8p", "pi", "idle")
        val b = a.copy(address = "t11", name = "Pi")
        val c = a.copy(address = "t99", name = "Build")
        val p = Project("sp", "Zen", "", listOf(a, b, c))
        assertEquals("Pi 1", p.sessionName(a))
        assertEquals("Pi 2", p.sessionName(b))
        assertEquals("Pi · Build", p.sessionName(c))
    }

    @Test
    fun preferChatButRememberExplicitSelection() {
        val p =
            projects(
                    JSONObject(
                        """{"projects":[{"name":"","id":"sp1","folder":"Apps","terminals":[{"address":"t1","agent":"fish","name":"Server"},{"address":"t2","agent":"pi","name":"Pi"},{"address":"t3","agent":"codex","name":"Codex","chat":true}]}]}"""
                    )
                )
                .single()
        assertEquals("Server", p.name)
        assertEquals("t3", p.preferred()?.address)
        assertEquals("t1", p.preferred("t1")?.address)
        assertEquals("t2", p.copy(terminals = p.terminals.take(2)).preferred("t3")?.address)
    }

    @Test
    fun nestedFoldersAppearOnceAndCanBeCollapsedAtAnyLevel() {
        val p = Project("id", "Name", "Work/A", emptyList())
        val list = listOf(p, p.copy(id = "other", folder = "Work/B"))
        assertEquals(
            listOf("Work", "A", "Name", "B", "Name"),
            treeRows(list, emptySet()).map { it.title },
        )
        assertEquals(listOf("Work"), treeRows(list, setOf("Work")).map { it.title })
        assertEquals(
            listOf("Work", "A", "B", "Name"),
            treeRows(list, setOf("Work/A")).map { it.title },
        )
    }
}
