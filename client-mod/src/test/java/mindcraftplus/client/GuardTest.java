package mindcraftplus.client;

import static mindcraftplus.client.control.Guard.PRESS;
import static mindcraftplus.client.control.Guard.RELEASE;
import static mindcraftplus.client.control.Guard.Verdict.PASS;
import static mindcraftplus.client.control.Guard.Verdict.STOP;
import static mindcraftplus.client.control.Guard.Verdict.SWALLOW;
import static org.junit.jupiter.api.Assertions.assertEquals;

import mindcraftplus.client.control.Guard;
import mindcraftplus.client.control.Guard.Now;
import org.junit.jupiter.api.Test;

class GuardTest {
    private static final int REPEAT = 2;
    private static final int W = 87;
    private static final int TAB = 258;
    private static final int LEFT_SHIFT = 340;
    private static final int[] SWITCHERS = {342, 346, 343, 347}; // both Alts, both Windows keys
    private static final int ALT = 4;

    private static final Now OWNER = new Now(false, true, false);
    private static final Now BOT = new Now(true, true, false);
    private static final Now BACKGROUND = new Now(true, false, false);
    private static final Now CHAT = new Now(true, true, true);

    private final Guard guard = new Guard();

    private Guard.Verdict press(Now now, int key, int modifiers) {
        return guard.key(now, PRESS, key, modifiers, false, false);
    }

    @Test
    void ownerInputIsNeverTouchedWhileTheOwnerHasControl() {
        assertEquals(PASS, press(OWNER, W, 0));
        assertEquals(PASS, press(OWNER, 342, 0));
        assertEquals(PASS, guard.button(OWNER, PRESS, false, false));
        assertEquals(PASS, guard.scroll(OWNER));
        assertEquals(PASS, guard.move(OWNER));
    }

    @Test
    void anyKeyClickScrollOrMoveStopsTheBot() {
        assertEquals(STOP, press(BOT, W, 0));
        assertEquals(STOP, press(BOT, LEFT_SHIFT, 0));
        assertEquals(STOP, guard.button(BOT, PRESS, false, false));
        assertEquals(STOP, guard.scroll(BOT));
        assertEquals(STOP, guard.move(BOT));
    }

    @Test
    void switchingAwayDoesNotStopIt() {
        for (int key : SWITCHERS) assertEquals(SWALLOW, press(BOT, key, 0));
        assertEquals(SWALLOW, press(BOT, TAB, ALT));
        assertEquals(STOP, press(BOT, TAB, 0), "Tab without Alt is a normal key");
        assertEquals(STOP, press(BOT, W, ALT), "Alt does not excuse other keys");
    }

    @Test
    void focusChangesDoNotStopItButTheNextInputDoes() {
        guard.cursorWillJump(); // focus lost
        assertEquals(SWALLOW, guard.move(BACKGROUND));
        guard.cursorWillJump(); // and back
        assertEquals(SWALLOW, guard.move(BOT), "the move the focus change made");
        assertEquals(STOP, guard.move(BOT), "a hand on the mouse");
        guard.cursorWillJump();
        assertEquals(STOP, press(BOT, W, 0));
        assertEquals(STOP, guard.button(BOT, PRESS, false, false));
    }

    @Test
    void inputForAnotherWindowIsIgnored() {
        assertEquals(SWALLOW, guard.move(BACKGROUND));
        assertEquals(SWALLOW, guard.scroll(BACKGROUND));
    }

    @Test
    void chatDoesNotStopIt() {
        assertEquals(PASS, guard.key(BOT, PRESS, 84, 0, false, true));
        assertEquals(PASS, press(CHAT, W, 0));
        assertEquals(PASS, guard.move(CHAT));
        assertEquals(PASS, guard.button(CHAT, PRESS, false, false));
    }

    @Test
    void lettingGoOfAKeyNeverStopsItNorLetsGoOfTheBotsKey() {
        assertEquals(PASS, guard.key(BOT, RELEASE, W, 0, false, false));
        assertEquals(SWALLOW, guard.key(BOT, RELEASE, W, 0, true, false));
        assertEquals(SWALLOW, guard.key(BOT, REPEAT, W, 0, false, false));
    }
}
