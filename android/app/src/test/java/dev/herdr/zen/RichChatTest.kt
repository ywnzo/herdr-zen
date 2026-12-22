package dev.herdr.zen

import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import org.junit.Assert.*
import org.junit.Test

class RichChatTest {
    @Test
    fun fencesPreserveIndentationAndIgnoreShorterClosers() {
        val message =
            parseChat("# Example\r\n````kotlin title\r\n  val n = 1  \r\n```\r\n````\r\n- Done")
        assertFalse(message.truncated)
        assertEquals(1, message.blocks.first().heading)
        assertEquals("Example", message.blocks.first().text)
        assertEquals("kotlin", message.blocks[1].language)
        assertEquals("  val n = 1  \n```", message.blocks[1].text)
        assertEquals("• Done", message.blocks.last().text)
    }

    @Test
    fun streamingFenceStaysLiteral() {
        val code = parseChat("~~~\n**not bold**\n\n  x").blocks.single()
        assertEquals("", code.language)
        assertEquals("**not bold**\n\n  x", code.text)
    }

    @Test
    fun linksRequireUnambiguousWebAddresses() {
        assertTrue(isSafeChatUrl("https://example.org/a?b=1#c"))
        assertTrue(isSafeChatUrl("HTTP://example.org"))
        for (url in
            listOf(
                "javascript:alert(1)",
                "intent://host",
                "file:///etc",
                "//host",
                "https:///path",
                "https://trusted.org@evil.org",
                "https://host\\@evil.org",
                "https://host/\u202eabc",
                "https://host/\n",
            )) {
            assertFalse(url, isSafeChatUrl(url))
        }
    }

    @Test
    fun boundsAdversarialLogsAndAvoidsSplittingSurrogates() {
        for (input in
            listOf("# h\n".repeat(10000), "[".repeat(1000000), "```\n" + "\n".repeat(50000))) {
            val result = parseChat(input)
            assertTrue(result.truncated)
            assertTrue(result.blocks.size <= 48)
            assertTrue(result.blocks.sumOf { it.text.length } <= 16384)
        }
        assertFalse(
            parseChat("x".repeat(16383) + "😀").blocks.single().text.last().isHighSurrogate()
        )
    }

    @Test
    fun inlineStylesAndSafeLinksLeaveCodeAndUnsafeMarkupLiteral() {
        val input = "**Bold** `*literal*` [docs](https://example.org) [bad](file:///tmp)"
        val rendered = chatInline(input, lightColorScheme()) {}
        assertEquals("Bold *literal* docs [bad](file:///tmp)", rendered.text)
        assertEquals(FontWeight.Bold, rendered.spanStyles.first().item.fontWeight)
        assertEquals(FontFamily.Monospace, rendered.spanStyles[1].item.fontFamily)
        val link = rendered.getLinkAnnotations(0, rendered.length).single()
        assertEquals("docs", rendered.text.substring(link.start, link.end))
    }

    @Test
    fun bareUrlsExcludeSentencePunctuationAndNeverLinkInsideCodeOrCredentials() {
        val input = "See https://example.org/path. `https://example.org` https://a@b.org"
        val rendered = chatInline(input, lightColorScheme()) {}
        val link = rendered.getLinkAnnotations(0, rendered.length).single()
        assertEquals("https://example.org/path", rendered.text.substring(link.start, link.end))
        assertEquals(input.replace("`", ""), rendered.text)
    }

    @Test
    fun truncatedBareDestinationIsNeverOpened() {
        val input = "See https://example.org"
        val rendered = chatInline(input, lightColorScheme(), truncated = true) {}
        assertEquals(input, rendered.text)
        assertTrue(rendered.getLinkAnnotations(0, rendered.length).isEmpty())
    }

    @Test
    fun highlightsTokensButNotKeywordsInsideStringsOrComments() {
        val code = "val x = \"true\" // 42"
        assertEquals(
            listOf("val", "\"true\"", "// 42"),
            codeTokens(code, "kt").map { code.substring(it.range) },
        )
        assertTrue(codeTokens("true ".repeat(5000), "js").size <= 256)
    }
}
