package dev.herdr.zen

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class UpdateTest {
    private val hash = "ab".repeat(32)

    private fun release(
        code: Int,
        name: String = "Herdr-Zen-1.0.0-rc9.apk",
        size: Long = 1234,
        digest: String = "sha256:$hash",
    ) =
        JSONObject()
            .put("tag_name", "android-$code")
            .put("draft", false)
            .put(
                "assets",
                JSONArray()
                    .put(JSONObject().put("name", name).put("size", size).put("digest", digest)),
            )

    @Test
    fun picksHighestNewerAndroidBuildIncludingReleaseCandidates() {
        val feed =
            JSONArray()
                .put(release(11).put("prerelease", true))
                .put(release(10))
                .put(release(12).put("draft", true))
        val found = nextUpdate(feed, 9)!!
        assertEquals(11L, found.code)
        assertEquals("1.0.0-rc9", found.version)
        assertEquals(hash, found.hash)
        assertNull(nextUpdate(feed, 11))
    }

    @Test
    fun rejectsUnsafeAmbiguousAndIncompleteReleases() {
        val ambiguous = release(10)
        ambiguous.getJSONArray("assets").put(release(10).getJSONArray("assets").get(0))
        assertNull(
            nextUpdate(
                JSONArray()
                    .put(ambiguous)
                    .put(release(11, "../other.apk"))
                    .put(release(12, size = 999999999))
                    .put(release(13, digest = ""))
                    .put(release(14).put("tag_name", "desktop-14")),
                9,
            )
        )
    }

    @Test
    fun packageSignerAndVersionMustAllMatch() {
        val update = nextUpdate(JSONArray().put(release(10)), 9)!!
        assertTrue(update.matches("dev.herdr.zen", 10, "1.0.0-rc9", setOf("a"), setOf("a")))
        assertFalse(update.matches("other", 10, "1.0.0-rc9", setOf("a"), setOf("a")))
        assertFalse(update.matches("dev.herdr.zen", 9, "1.0.0-rc9", setOf("a"), setOf("a")))
        assertFalse(update.matches("dev.herdr.zen", 10, "1.0.0-rc9", setOf("a"), setOf("b")))
        assertFalse(update.matches("dev.herdr.zen", 10, "1.0.0-rc9", emptySet(), emptySet()))
    }
}
