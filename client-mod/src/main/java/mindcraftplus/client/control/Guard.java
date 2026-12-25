package mindcraftplus.client.control;

/**
 * Decides what a physical input event does while the bot plays. Holds no game objects, so it can be tested alone.
 */
public final class Guard {
    public enum Verdict {
        /** The game gets the event. */
        PASS,
        /** The game does not get the event, and the bot plays on. */
        SWALLOW,
        /** The owner takes control back, then the game gets the event. */
        STOP
    }

    /** What is going on when the event arrives. */
    public record Now(boolean botHasControl, boolean focused, boolean chatOpen) {}

    public static final int RELEASE = 0;
    public static final int PRESS = 1;

    // GLFW's numbers
    private static final int KEY_TAB = 258;
    private static final int KEY_LEFT_ALT = 342;
    private static final int KEY_RIGHT_ALT = 346;
    private static final int KEY_LEFT_SUPER = 343;
    private static final int KEY_RIGHT_SUPER = 347;
    private static final int MOD_ALT = 4;

    private boolean cursorWillJump;

    /**
     * A key event.
     * @param heldByBot whether the bot is holding this same key down
     * @param opensChat whether this key opens chat or the command line now
     */
    public Verdict key(Now now, int action, int key, int modifiers, boolean heldByBot, boolean opensChat) {
        if (now.botHasControl && now.focused && !now.chatOpen && switchesWindow(key, modifiers)) return Verdict.SWALLOW;
        return pressable(now, action, heldByBot, opensChat);
    }

    /** A mouse button event. Chat can be bound to a button too. */
    public Verdict button(Now now, int action, boolean heldByBot, boolean opensChat) {
        return pressable(now, action, heldByBot, opensChat);
    }

    public Verdict scroll(Now now) {
        return pressable(now, PRESS, false, false);
    }

    public Verdict move(Now now) {
        if (now.botHasControl && now.focused && !now.chatOpen && cursorWillJump) {
            cursorWillJump = false;
            return Verdict.SWALLOW;
        }
        return pressable(now, PRESS, false, false);
    }

    /**
     * The window gained or lost focus, or the game grabbed or freed the cursor. Either can move the cursor without
     * the owner's hand, so one move is let go by. A hand on the mouse makes many moves, and the next one counts.
     */
    public void cursorWillJump() {
        cursorWillJump = true;
    }

    private static Verdict pressable(Now now, int action, boolean heldByBot, boolean opensChat) {
        if (!now.botHasControl) return Verdict.PASS;
        // a key let go is not a request for control. Letting go of W must not let go of the W the bot is holding
        if (action == RELEASE) return heldByBot ? Verdict.SWALLOW : Verdict.PASS;
        // a mouse passing over a window in the background, or scrolling there, is meant for something else
        if (!now.focused) return Verdict.SWALLOW;
        if (now.chatOpen) return Verdict.PASS;
        // the repeats of a key that was already down before the bot took over
        if (action != PRESS) return Verdict.SWALLOW;
        return opensChat ? Verdict.PASS : Verdict.STOP;
    }

    /** Alt, Tab after Alt and the Windows key: how one leaves for another app while the bot plays on. */
    private static boolean switchesWindow(int key, int modifiers) {
        return switch (key) {
            case KEY_LEFT_ALT, KEY_RIGHT_ALT, KEY_LEFT_SUPER, KEY_RIGHT_SUPER -> true;
            case KEY_TAB -> (modifiers & MOD_ALT) != 0;
            default -> false;
        };
    }
}
