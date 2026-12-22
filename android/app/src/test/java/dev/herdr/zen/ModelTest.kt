package dev.herdr.zen

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ModelTest {
    @Test
    fun adaptiveBreakpoints() {
        assertEquals(1, panes(599, true, true, false))
        assertEquals(2, panes(600, true, false, false))
        assertEquals(2, panes(839, true, true, false))
        assertEquals(3, panes(840, true, true, false))
        assertEquals(1, panes(1280, true, true, true))
    }

    @Test
    fun targetIsScopedToMachineAndTerminal() {
        val record =
            JSONObject(
                """{"projects":[{"id":"s","name":"Demo","folder":"Work","terminals":[{"address":"t1","agent":"Pi","name":"Review","state":"idle"},{"address":"t2","state":"working"}]}]}"""
            )
        val project = projects(record).single()
        assertEquals("Work", project.folder)
        val a = Target("one", project.id, project.terminals.last().address)
        assertNotEquals(a, a.copy(machine = "two"))
        assertEquals("t2", a.request("read").getString("terminal"))
        assertEquals("s", a.request("read").getString("project"))
    }

    @Test
    fun preservesRealLineNumbersAndRevision() {
        val snap =
            snapshot(
                JSONObject(
                    """{"revision":"abc","tasks":[{"text":"check","line":44,"done":false}]}"""
                )
            )
        assertEquals("abc", snap.revision)
        assertEquals(44, snap.tasks.single().line)
    }

    @Test
    fun parsesVerifiedMessages() {
        val result = snapshot(JSONObject("""{"messages":[{"kind":"user","text":"Hi"}]}"""))
        assertEquals(Message("user", "Hi"), result.messages.single())
    }
}
