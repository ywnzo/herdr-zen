package dev.herdr.zen

import java.nio.file.Files
import java.nio.file.attribute.PosixFilePermissions
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class InstallTest {
    @get:Rule val home = TemporaryFolder()
    private val destination
        get() = home.root.resolve(".local/share/herdr-zen")

    private fun runInstaller(payload: ByteArray): Boolean {
        val builder = ProcessBuilder("sh", "-c", INSTALL_COMMAND)
        builder.environment()["HOME"] = home.root.path
        val process = builder.start()
        process.outputStream.use { it.write(payload) }
        val response = process.inputStream.readBytes()
        val status = process.waitFor()
        if (status != 0) return false
        BridgeOutput().apply { write(response) }.result(status)
        return true
    }

    @Test
    fun installsOnlyBundledFilesPrivatelyAndReplacesInsteadOfTruncating() {
        assertFalse(Ssh().connected)
        assertTrue(runInstaller(installPayload { it.toByteArray() }))
        val names =
            setOf(
                "bridge.py",
                "files.py",
                "history.py",
                "agent.py",
                "manage.py",
                "pi-session.py",
                "codex-session.py",
                "history-preview.py",
            )
        assertEquals(names, destination.list()!!.toSet())
        val old = home.root.resolve("old").toPath()
        Files.createLink(old, destination.resolve("bridge.py").toPath())
        assertTrue(runInstaller(installPayload { "new $it".toByteArray() }))
        assertEquals("bridge.py", old.toFile().readText())
        for (name in names) {
            val file = destination.resolve(name)
            assertEquals("new $name", file.readText())
            assertEquals(
                "rw-------",
                PosixFilePermissions.toString(Files.getPosixFilePermissions(file.toPath())),
            )
        }
    }

    @Test
    fun rejectsUnexpectedNamesAndSymlinksBeforeReplacingAnything() {
        val payload = installPayload { it.toByteArray() }
        val bad = JSONObject(String(payload)).put("../escape", "YQ==")
        assertFalse(runInstaller(bad.toString().toByteArray()))
        val outside = home.newFolder().toPath()
        val share = requireNotNull(destination.parentFile)
        for (dir in listOf(requireNotNull(share.parentFile), share, destination)) {
            Files.createSymbolicLink(dir.toPath(), outside)
            assertFalse(runInstaller(payload))
            assertTrue(outside.toFile().list()!!.isEmpty())
            Files.delete(dir.toPath())
            Files.createDirectory(
                dir.toPath(),
                PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")),
            )
        }
        Files.createSymbolicLink(
            destination.resolve("bridge.py").toPath(),
            outside.resolve("target"),
        )
        assertFalse(runInstaller(payload))
        assertArrayEquals(arrayOf("bridge.py"), destination.list())
        assertFalse(Files.exists(outside.resolve("target")))
    }
}
