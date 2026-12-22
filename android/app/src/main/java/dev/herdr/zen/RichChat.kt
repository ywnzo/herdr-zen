package dev.herdr.zen

import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.DisableSelection
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.*
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.net.URI
import java.net.URISyntaxException

internal data class ChatBlock(
    val text: String,
    val language: String? = null,
    val heading: Int = 0,
    val quote: Boolean = false,
)

internal data class ChatDocument(val blocks: List<ChatBlock>, val truncated: Boolean)

// Bound work before splitting lines, allocating spans or creating Compose nodes.
private const val MaxChars = 16384
private const val MaxLines = 200
private const val MaxBlocks = 48
private val headingMarker = Regex("^(#{1,6})[ \\t]+")
private val bulletMarker = Regex("^(\\s*)[-+*][ \\t]+")

internal fun parseChat(text: String): ChatDocument {
    var end = minOf(text.length, MaxChars)
    if (end < text.length && text[end - 1].isHighSurrogate()) end--
    val lines = text.substring(0, end).lineSequence().take(MaxLines + 1).toList()
    val limit = minOf(lines.size, MaxLines)
    val blocks = mutableListOf<ChatBlock>()
    var i = 0
    while (i < limit && blocks.size < MaxBlocks) {
        val line = lines[i++]
        val start = line.trimStart()
        if (start.startsWith("```") || start.startsWith("~~~")) {
            val fence = start.takeWhile { it == start.first() }
            val language =
                start.drop(fence.length).trimStart().take(32).takeWhile { !it.isWhitespace() }
            val first = i
            while (i < limit) {
                val candidate = lines[i].trim()
                if (candidate.length >= fence.length && candidate.all { it == fence.first() }) break
                i++
            }
            blocks += ChatBlock(lines.subList(first, i).joinToString("\n"), language)
            if (i < limit) i++
            continue
        }
        if (start.isEmpty()) continue
        val heading = headingMarker.find(start)
        if (heading != null) {
            blocks +=
                ChatBlock(start.drop(heading.value.length), heading = heading.groupValues[1].length)
            continue
        }
        val quote = start.startsWith('>')
        val body = buildString {
            var current = line
            while (true) {
                if (quote) append(current.trimStart().drop(1).removePrefix(" "))
                else append(bulletMarker.replaceFirst(current, "$1• "))
                if (i == limit) break
                val next = lines[i].trimStart()
                if (
                    next.isEmpty() ||
                        next.startsWith('>') != quote ||
                        next.startsWith("```") ||
                        next.startsWith("~~~") ||
                        headingMarker.containsMatchIn(next)
                )
                    break
                append('\n')
                current = lines[i++]
            }
        }
        blocks += ChatBlock(body, quote = quote)
    }
    return ChatDocument(blocks, end < text.length || i < lines.size)
}

internal fun isSafeChatUrl(url: String): Boolean {
    if (url.length !in 1..2048 || url.any { it !in '!'..'~' }) return false
    return try {
        val uri = URI(url)
        (uri.scheme.equals("https", true) || uri.scheme.equals("http", true)) &&
            uri.host != null &&
            uri.rawUserInfo == null &&
            uri.port <= 65535
    } catch (_: URISyntaxException) {
        false
    }
}

private val inlinePattern =
    Regex(
        """`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*|~~([^~\n]+)~~|""" +
            """\[([^\[\]\n]{1,256})\]\(([^()\s]{1,2048})\)|(?<!\S)(?i:https?://)\S+|\b_([^_\n]+)_\b"""
    )

internal fun chatInline(
    text: String,
    palette: ColorScheme,
    truncated: Boolean = false,
    open: (String) -> Unit,
) = buildAnnotatedString {
    var cursor = 0
    var links = 0
    for (match in inlinePattern.findAll(text).take(96)) {
        append(text, cursor, match.range.first)
        val groups = match.groupValues
        when {
            groups[1].isNotEmpty() ->
                withStyle(
                    SpanStyle(
                        fontFamily = FontFamily.Monospace,
                        background = palette.surfaceVariant,
                    )
                ) {
                    append(groups[1])
                }
            groups[2].isNotEmpty() || groups[3].isNotEmpty() ->
                withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(groups[2] + groups[3]) }
            groups[4].isNotEmpty() ->
                withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { append(groups[4]) }
            groups[5].isNotEmpty() ->
                withStyle(SpanStyle(textDecoration = TextDecoration.LineThrough)) {
                    append(groups[5])
                }
            groups[8].isNotEmpty() ->
                withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { append(groups[8]) }
            else -> {
                val bare = groups[7].isEmpty()
                val url =
                    if (bare) match.value.trimEnd('.', ',', ';', ':', '!', '?', ')', ']')
                    else groups[7]
                val partial = bare && truncated && match.range.last == text.lastIndex
                if (!partial && links < 8 && isSafeChatUrl(url)) {
                    val style =
                        SpanStyle(
                            color = palette.primary,
                            textDecoration = TextDecoration.Underline,
                        )
                    withLink(LinkAnnotation.Url(url, TextLinkStyles(style)) { open(url) }) {
                        append(if (bare) url else groups[6])
                    }
                    if (bare) append(match.value.drop(url.length))
                    links++
                } else append(match.value)
            }
        }
        cursor = match.range.last + 1
    }
    append(text, cursor, text.length)
}

internal enum class CodeKind {
    Keyword,
    Literal,
    Comment,
}

internal data class CodeToken(val range: IntRange, val kind: CodeKind)

private val keywords =
    setOf(
        "as",
        "async",
        "await",
        "break",
        "case",
        "catch",
        "class",
        "const",
        "continue",
        "data",
        "def",
        "do",
        "else",
        "enum",
        "export",
        "extends",
        "finally",
        "fn",
        "for",
        "from",
        "fun",
        "func",
        "function",
        "if",
        "import",
        "in",
        "interface",
        "is",
        "let",
        "new",
        "object",
        "package",
        "private",
        "public",
        "return",
        "static",
        "struct",
        "suspend",
        "switch",
        "throw",
        "try",
        "type",
        "val",
        "var",
        "void",
        "when",
        "while",
        "yield",
        "select",
        "where",
        "insert",
        "into",
        "update",
        "and",
        "or",
        "join",
    )

// Non-recursive scanner: even an unterminated string or comment consumes its input once.
internal fun codeTokens(code: String, language: String): List<CodeToken> = buildList {
    val comment =
        when (language.lowercase()) {
            "py",
            "python",
            "rb",
            "ruby",
            "sh",
            "bash",
            "zsh",
            "shell",
            "yaml",
            "yml",
            "toml" -> "#"
            "sql",
            "lua" -> "--"
            else -> "//"
        }
    var i = 0
    while (i < code.length && size < 256) {
        val start = i
        val c = code[i++]
        val kind =
            when {
                code.startsWith(comment, start) -> {
                    while (i < code.length && code[i] != '\n') i++
                    CodeKind.Comment
                }
                c == '"' || c == '\'' || c == '`' -> {
                    while (i < code.length && code[i] != '\n') {
                        val next = code[i++]
                        if (next == c) break
                        if (next == '\\' && i < code.length) i++
                    }
                    CodeKind.Literal
                }
                c.isLetterOrDigit() || c == '_' -> {
                    while (i < code.length && (code[i].isLetterOrDigit() || code[i] == '_')) i++
                    when (code.substring(start, i).lowercase()) {
                        "true",
                        "false",
                        "null",
                        "none",
                        "nil" -> CodeKind.Literal
                        in keywords -> CodeKind.Keyword
                        else -> if (c.isDigit()) CodeKind.Literal else continue
                    }
                }
                else -> continue
            }
        add(CodeToken(start until i, kind))
    }
}

@Composable
fun RichChat(text: String, modifier: Modifier = Modifier) {
    val document = remember(text) { parseChat(text) }
    val palette = colors
    var destination by remember(text) { mutableStateOf<String?>(null) }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        document.blocks.forEachIndexed { index, block ->
            val truncated = document.truncated && index == document.blocks.lastIndex
            if (block.language != null) {
                ChatCode(block, truncated)
            } else {
                val content =
                    remember(block.text, palette, truncated, text) {
                        chatInline(block.text, palette, truncated) { destination = it }
                    }
                val size =
                    when (block.heading) {
                        1 -> 24
                        2 -> 21
                        0 -> 17
                        else -> 18
                    }
                Text(
                    content,
                    modifier =
                        when {
                            block.heading > 0 -> Modifier.semantics { heading() }
                            block.quote ->
                                Modifier.background(
                                        palette.surfaceVariant,
                                        MaterialTheme.shapes.small,
                                    )
                                    .padding(10.dp)
                            else -> Modifier
                        },
                    color = palette.onSurface,
                    fontSize = size.sp,
                    lineHeight = (size + 9).sp,
                    fontWeight = if (block.heading > 0) FontWeight.Bold else FontWeight.Normal,
                )
            }
        }
        if (document.truncated) Text("Message truncated", color = palette.onSurfaceVariant)
    }
    destination?.let { url ->
        DisableSelection {
            val handler = LocalUriHandler.current
            val context = LocalContext.current
            AlertDialog(
                onDismissRequest = { destination = null },
                title = { Text("Open external link?") },
                text = { Text(url, Modifier.verticalScroll(rememberScrollState())) },
                confirmButton = {
                    TextButton(
                        onClick = {
                            destination = null
                            try {
                                handler.openUri(url)
                            } catch (_: RuntimeException) {
                                Toast.makeText(context, "Could not open link", Toast.LENGTH_SHORT)
                                    .show()
                            }
                        }
                    ) {
                        Text("Open")
                    }
                },
                dismissButton = { TextButton(onClick = { destination = null }) { Text("Cancel") } },
            )
        }
    }
}

@Composable
private fun ChatCode(block: ChatBlock, excerpt: Boolean) {
    val palette = colors
    val highlighted =
        remember(block, palette) {
            buildAnnotatedString {
                append(block.text)
                for (token in codeTokens(block.text, block.language.orEmpty())) {
                    val color =
                        when (token.kind) {
                            CodeKind.Keyword -> palette.primary
                            CodeKind.Literal -> palette.secondary
                            CodeKind.Comment -> palette.onSurfaceVariant
                        }
                    addStyle(SpanStyle(color = color), token.range.first, token.range.last + 1)
                }
            }
        }
    Column(
        Modifier.fillMaxWidth()
            .background(palette.surfaceContainer, MaterialTheme.shapes.medium)
            .padding(horizontal = 12.dp)
    ) {
        DisableSelection {
            val clipboard = LocalClipboardManager.current
            val context = LocalContext.current
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    block.language.orEmpty().ifBlank { "Code" },
                    Modifier.weight(1f),
                    color = palette.onSurfaceVariant,
                    style = MaterialTheme.typography.labelLarge,
                )
                TextButton(
                    onClick = {
                        clipboard.setText(AnnotatedString(block.text))
                        if (android.os.Build.VERSION.SDK_INT < 33)
                            Toast.makeText(context, "Copied", Toast.LENGTH_SHORT).show()
                    },
                    enabled = block.text.isNotEmpty(),
                ) {
                    Text(if (excerpt) "Copy excerpt" else "Copy code")
                }
            }
        }
        Text(
            highlighted,
            Modifier.padding(bottom = 12.dp),
            color = palette.onSurface,
            fontFamily = FontFamily.Monospace,
            fontSize = 15.sp,
            lineHeight = 23.sp,
        )
    }
}
