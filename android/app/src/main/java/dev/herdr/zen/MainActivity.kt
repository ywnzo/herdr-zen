package dev.herdr.zen

import android.os.Bundle
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.pager.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.*
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import kotlinx.coroutines.delay

val colors
    @Composable get() = MaterialTheme.colorScheme
private val kiln =
    darkColorScheme(
        background = Color(0xff0b0b0b),
        surface = Color(0xff0b0b0b),
        surfaceContainer = Color(0xff131313),
        surfaceVariant = Color(0xff1a1a1a),
        primary = Color(0xffe6b99d),
        onPrimary = Color(0xff24170f),
        onSurface = Color(0xfff5efe3),
        onSurfaceVariant = Color(0xffb3a693),
        secondaryContainer = Color(0xff3b2d26),
        onSecondaryContainer = Color(0xfff5efe3),
        secondary = Color(0xff90b99f),
        outlineVariant = Color(0xff302b26),
    )
private val paper =
    lightColorScheme(
        background = Color.White,
        surface = Color.White,
        surfaceContainer = Color(0xfffafaf9),
        surfaceVariant = Color(0xfff1f1ee),
        primary = Color(0xff1f62d0),
        onSurface = Color(0xff1b1b1e),
        onSurfaceVariant = Color(0xff69696b),
        secondaryContainer = Color(0xffe4ecfc),
        secondary = Color(0xff307050),
        onSecondaryContainer = Color(0xff1b1b1e),
        outlineVariant = Color(0xffdededb),
    )

class MainActivity : ComponentActivity() {
    private lateinit var workspace: Workspace

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            val vm: Workspace = viewModel()
            workspace = vm
            LaunchedEffect(vm.paper) {
                val style = if (vm.paper) SystemBarStyle.light(0, 0) else SystemBarStyle.dark(0)
                enableEdgeToEdge(style, style)
            }
            MaterialTheme(colorScheme = if (vm.paper) paper else kiln) {
                Surface(Modifier.fillMaxSize()) { App(vm) }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        if (::workspace.isInitialized) workspace.foreground = true
    }

    override fun onPause() {
        if (::workspace.isInitialized) workspace.foreground = false
        super.onPause()
    }

    override fun onKeyDown(code: Int, event: KeyEvent): Boolean {
        if (
            ::workspace.isInitialized &&
                !workspace.connecting &&
                event.isCtrlPressed &&
                event.isAltPressed &&
                event.repeatCount == 0
        ) {
            when (code) {
                KeyEvent.KEYCODE_M -> {
                    workspace.page = Page.Chat
                    workspace.zen = !workspace.zen
                    return true
                }
                KeyEvent.KEYCODE_ENTER -> {
                    workspace.page =
                        if (workspace.page == Page.Terminal) Page.Chat else Page.Terminal
                    return true
                }
            }
        }
        return super.onKeyDown(code, event)
    }
}

@Composable
fun Tool(label: String, image: ImageVector, selected: Boolean = false, action: () -> Unit) {
    IconButton(onClick = action) {
        Icon(
            image,
            label,
            tint = if (selected) colors.primary else colors.onSurface,
            modifier = Modifier.size(22.dp),
        )
    }
}

@Composable
fun RowScope.Title(title: String, sub: String = "") {
    Column(Modifier.weight(1f).padding(horizontal = 8.dp)) {
        Text(
            title,
            fontSize = 22.sp,
            fontFamily = FontFamily.Serif,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (sub.isNotEmpty())
            Text(
                sub,
                fontSize = 12.sp,
                color = colors.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
    }
}

fun Page.symbol() =
    when (this) {
        Page.Projects -> Icons.Outlined.Folder
        Page.Chat -> Icons.AutoMirrored.Outlined.Chat
        Page.Terminal -> Icons.Outlined.Terminal
        Page.Todo -> Icons.Outlined.CheckBox
        Page.Files -> Icons.Outlined.Description
        Page.Changes -> Icons.Outlined.AccountTree
        Page.Status -> Icons.Outlined.MonitorHeart
    }

@Composable
private fun Grip(change: (Float) -> Unit) {
    val resize by rememberUpdatedState(change)
    Box(
        Modifier.width(14.dp).fillMaxHeight().pointerInput(Unit) {
            detectHorizontalDragGestures { event, amount ->
                event.consume()
                resize(amount / density)
            }
        },
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.size(2.dp, 46.dp).background(colors.outlineVariant))
    }
}

@Composable
private fun App(vm: Workspace) {
    LaunchedEffect(vm) { vm.resumeConnections() }
    val updates: Updates = viewModel()
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(owner, updates) {
        owner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { updates.refresh() }
    }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(lifecycle, vm.demo, vm.target) {
        if (!vm.demo)
            lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                var tick = 0
                while (true) {
                    delay(2000)
                    vm.tick(++tick % 6 == 0)
                }
            }
    }
    var leftSize by remember { mutableFloatStateOf(254f) }
    var rightSize by remember { mutableFloatStateOf(300f) }
    BoxWithConstraints(Modifier.fillMaxSize().safeDrawingPadding().imePadding()) {
        val width = maxWidth.value.toInt()
        val phone = width < 600
        val wide = width >= 840
        val showRight = !phone && !vm.zen && (vm.right ?: wide)
        val showLeft = panes(width, vm.sidebar, showRight, vm.zen) > (if (showRight) 2 else 1)
        val left = leftSize.coerceIn(178f, maxOf(178f, width * .32f))
        val right =
            rightSize.coerceIn(
                205f,
                maxOf(205f, minOf(width * .38f, width - 350f - (if (showLeft) left else 0f))),
            )
        val focus = if (vm.page == Page.Terminal) Page.Terminal else Page.Chat
        val page = if (phone && !vm.zen) vm.page else focus
        fun panel(p: Page) {
            if (phone) vm.page = p
            else {
                vm.right = !(showRight && vm.panel == p)
                vm.panel = p
            }
        }
        BackHandler(vm.zen || (phone && page != Page.Projects) || showRight) {
            when {
                vm.zen -> vm.zen = false
                phone -> vm.page = Page.Projects
                else -> vm.right = false
            }
        }
        Column(Modifier.fillMaxSize()) {
            UpdateBanner(updates)
            if (vm.error != null && !vm.connecting)
                Row(
                    Modifier.fillMaxWidth().background(colors.errorContainer),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        vm.error!!,
                        Modifier.weight(1f).padding(10.dp),
                        color = colors.onErrorContainer,
                        fontSize = 13.sp,
                        maxLines = 4,
                    )
                    TextButton(
                        onClick = {
                            vm.error = null
                            vm.refresh(true)
                        }
                    ) {
                        Text("Refresh", color = colors.onErrorContainer)
                    }
                }
            Row(Modifier.weight(1f).fillMaxWidth()) {
                if (showLeft) {
                    Column(
                        Modifier.width((left - 14).dp)
                            .fillMaxHeight()
                            .background(colors.surfaceContainer)
                    ) {
                        Projects(vm)
                    }
                    Grip { leftSize = (left + it).coerceIn(178f, width * .32f) }
                }
                @Composable
                fun Content(page: Page) {
                    Column(Modifier.fillMaxSize()) {
                        when (page) {
                            Page.Projects -> Projects(vm, phone = true)
                            Page.Chat,
                            Page.Terminal -> {
                                val singleBar =
                                    width -
                                        (if (showLeft) left else 0f) -
                                        (if (showRight) right else 0f) >= 540
                                @Composable
                                fun PanelTools(close: () -> Unit = {}) {
                                    if (wide && !vm.demo) {
                                        var menu by remember { mutableStateOf(false) }
                                        Box {
                                            Tool(
                                                "Split terminal",
                                                Icons.Outlined.VerticalSplit,
                                                vm.split != null,
                                            ) {
                                                menu = true
                                            }
                                            DropdownMenu(menu, { menu = false }) {
                                                var any = false
                                                vm.machines.forEach { (machine, projects) ->
                                                    projects.forEach { project ->
                                                        project.terminals.forEach { t ->
                                                            val next =
                                                                Target(
                                                                    machine,
                                                                    project.id,
                                                                    t.address,
                                                                )
                                                            if (next != vm.target && !t.chat) {
                                                                any = true
                                                                DropdownMenuItem(
                                                                    text = {
                                                                        Text(
                                                                            "${project.name} · ${project.sessionName(t)}\n$machine"
                                                                        )
                                                                    },
                                                                    onClick = {
                                                                        close()
                                                                        vm.split = next
                                                                        vm.right = false
                                                                        vm.sidebar = false
                                                                        menu = false
                                                                    },
                                                                )
                                                            }
                                                        }
                                                    }
                                                }
                                                if (!any)
                                                    DropdownMenuItem(
                                                        text = {
                                                            Text(
                                                                "Open another terminal on desktop first"
                                                            )
                                                        },
                                                        enabled = false,
                                                        onClick = {},
                                                    )
                                            }
                                        }
                                    }
                                    listOf(Page.Files, Page.Changes, Page.Todo).forEach { p ->
                                        Tool(p.name, p.symbol(), showRight && vm.panel == p) {
                                            close()
                                            panel(p)
                                        }
                                    }
                                }
                                Row(
                                    Modifier.fillMaxWidth().padding(4.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    if (!phone && !vm.zen)
                                        Tool(
                                            "Toggle projects",
                                            Icons.AutoMirrored.Outlined.ViewSidebar,
                                            showLeft,
                                        ) {
                                            vm.sidebar = !showLeft
                                            if (!wide) vm.right = false
                                        }
                                    TerminalPicker(vm, Modifier.weight(1f))
                                    val other = if (page == Page.Chat) Page.Terminal else Page.Chat
                                    Tool("Switch to $other", other.symbol()) { vm.page = other }
                                    if (phone && !vm.zen) PhoneMenu(vm, page)
                                    else if (!vm.zen && singleBar) PanelTools()
                                    else if (!vm.zen) {
                                        var more by remember { mutableStateOf(false) }
                                        Box {
                                            Tool("Workspace tools", Icons.Outlined.MoreVert) {
                                                more = true
                                            }
                                            DropdownMenu(more, { more = false }) {
                                                Row { PanelTools { more = false } }
                                            }
                                        }
                                    }
                                    Tool(
                                        if (vm.zen) "Exit Zen Mode" else "Zen Mode",
                                        if (vm.zen) Icons.Outlined.FullscreenExit
                                        else Icons.Outlined.Fullscreen,
                                    ) {
                                        vm.zen = !vm.zen
                                    }
                                }

                                val split = vm.split
                                val peer = split?.let { vm.connection(it) }
                                Row(Modifier.weight(1f)) {
                                    Column(Modifier.weight(1f)) { Conversation(vm, page) }
                                    if (wide && !vm.zen && split != null && peer != null) {
                                        Column(Modifier.weight(1f)) {
                                            Row(verticalAlignment = Alignment.CenterVertically) {
                                                val p =
                                                    vm.machines[split.machine]?.find {
                                                        it.id == split.project
                                                    }
                                                val t =
                                                    p?.terminals?.find {
                                                        it.address == split.terminal
                                                    }
                                                Title(
                                                    p?.name ?: "Terminal",
                                                    if (t != null) p.sessionName(t)
                                                    else split.machine,
                                                )
                                                Tool("Close split", Icons.Outlined.Close) {
                                                    vm.split = null
                                                }
                                            }
                                            LiveTerminal(
                                                peer,
                                                split,
                                                vm.paper,
                                                Modifier.weight(1f).fillMaxWidth(),
                                            )
                                        }
                                    }
                                }
                            }
                            else -> Inspector(vm, page, phone = true) { vm.page = Page.Chat }
                        }
                    }
                }
                Box(Modifier.weight(1f).fillMaxHeight()) {
                    if (phone && !vm.zen && page in swipePages) {
                        val pager =
                            rememberPagerState(initialPage = swipePages.indexOf(page)) {
                                swipePages.size
                            }
                        LaunchedEffect(page, pager) {
                            val index = swipePages.indexOf(page)
                            if (pager.settledPage != index) pager.scrollToPage(index)
                            snapshotFlow { pager.settledPage }
                                .collect { settled ->
                                    if (vm.page == page && settled != index)
                                        vm.page = swipePages[settled]
                                }
                        }
                        HorizontalPager(
                            state = pager,
                            modifier = Modifier.fillMaxSize(),
                            key = { swipePages[it].name },
                        ) { index ->
                            Content(swipePages[index])
                        }
                    } else Content(page)
                }
                if (showRight) {
                    Grip { rightSize = (right - it).coerceIn(205f, width * .38f) }
                    Column(
                        Modifier.width((right - 14).dp)
                            .fillMaxHeight()
                            .background(colors.surfaceContainer)
                    ) {
                        Inspector(vm, vm.panel) { vm.right = false }
                    }
                }
            }
            if (!phone && !vm.zen)
                Row(
                    Modifier.fillMaxWidth().background(colors.surfaceContainer),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    TextButton(onClick = { panel(Page.Changes) }) {
                        Icon(Page.Changes.symbol(), null, Modifier.size(16.dp))
                        Text("  " + vm.data.branch.ifBlank { "Changes" }, maxLines = 1)
                    }
                    Spacer(Modifier.weight(1f))
                    vm.data.usage.firstOrNull()?.let {
                        TextButton(onClick = { panel(Page.Status) }) { Text(it) }
                    }
                    TextButton(onClick = { panel(Page.Status) }) {
                        Text(if (vm.demo) "Demo  ·  Status" else "SSH  ·  Status")
                    }
                    Tool("Refresh", Icons.Outlined.Refresh) { vm.refresh(true) }
                    Tool("Machines", Icons.Outlined.Dns) { vm.connecting = true }
                }
        }
        if (vm.connecting) Connect(vm)
    }
}
