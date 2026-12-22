package dev.herdr.zen

import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class LiveTerminalTest {
    private val target = Target("ignored", "space_1-a.b", "t0az")

    @Test
    fun attachOnlyInvokesTheIsolatedBridge() {
        assertEquals(
            "python3 -I \"\$HOME/.local/share/herdr-zen/bridge.py\" attach 'space_1-a.b' 't0az'",
            attachCommand(target),
        )
        assertThrows(IOException::class.java) { Ssh().terminal(target) }
    }

    @Test
    fun rejectsInvalidAddressesAndShellSyntaxBeforeOpeningAChannel() {
        for (bad in listOf("", "t", "tA", "T0", "t0\n", "t0;id", "t0/t1", "t1'", "t²")) {
            assertThrows(IllegalArgumentException::class.java) {
                Ssh().terminal(target.copy(terminal = bad))
            }
        }
        for (bad in listOf("", "x/y", "\u0000", "x\n", "a'b", "$(id)", "a;id")) {
            assertThrows(IllegalArgumentException::class.java) {
                Ssh().terminal(target.copy(project = bad))
            }
        }
    }

    @Test
    fun dimensionsAreBoundedAndNeverParsedFromInput() {
        assertEquals(TerminalSize(80, 24), TerminalSize.parse("80,24"))
        for (bad in listOf("0,10", "2,-1", "99999,2", "1,2,3", "input:80,24", "3,4\n")) {
            assertEquals(null, TerminalSize.parse(bad))
        }
    }
}
