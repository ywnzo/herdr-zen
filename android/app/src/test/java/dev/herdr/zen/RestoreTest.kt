package dev.herdr.zen

import org.junit.Assert.*
import org.junit.Test

class RestoreTest {
    @Test
    fun onlyActiveSavedRemotesResume() {
        val a = Host("box", 22, "zen", "pin")
        val b = a.copy(port = 2222)
        val c = a.copy(user = "other")
        val hosts = listOf(a, b, c)
        assertEquals(
            listOf(a, b),
            resumeHosts(hosts, setOf(b.id, a.id, "gone")).sortedBy { it.port },
        )
        assertTrue(resumeHosts(hosts, emptySet()).isEmpty())
        assertTrue(resumeHosts(listOf(a.copy(fingerprint = "")), setOf(a.id)).isEmpty())
    }

    @Test
    fun automaticAndBiometricKeysAreSeparate() {
        assertNotEquals(loginAlias("zen.abc", true), loginAlias("zen.abc", false))
        assertEquals("zen.abc", loginAlias("zen.abc", false))
    }
}
