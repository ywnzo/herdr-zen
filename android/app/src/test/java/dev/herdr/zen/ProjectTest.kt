package dev.herdr.zen

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ProjectTest {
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
