package mindcraftplus.client.control;

/**
 * Which vision mode is on: sight, or see-all, in which everything the client has loaded may leave the mod. It begins as
 * sight each time the game starts.
 *
 * Only the owner switches it, by typing the command in the game. A command can also come from text or a dialog that is
 * clicked, which a server can write, and which runs the same way. So see-all is switched on only within the key press of Enter
 * that sends the line in the chat window.
 */
public final class Vision {
    public enum Answer { SWITCHED, ALREADY, NOT_TYPED }

    private static final int ENTER = 257;
    private static final int KEYPAD_ENTER = 335;

    private boolean seeAll;
    private boolean sending; // the owner's Enter in the chat window is being worked on right now
    private long id;

    public boolean seesAll() {
        return seeAll;
    }

    /** Another one after each switch, also over several starts of the game, so that Node can tell two see-alls apart. 0 before the first. */
    public long id() {
        return id;
    }

    /** A key of the owner's went down, before the game handles it. Never call it for one the mod pressed itself. */
    public void key(int key, boolean chatOpen) {
        sending = chatOpen && (key == ENTER || key == KEYPAD_ENTER);
    }

    /** Whatever else happens: from here on nothing is being typed. */
    public void somethingElse() {
        sending = false;
    }

    public boolean isTyped() {
        return sending;
    }

    public Answer seeAll(long now) {
        if (!sending) return Answer.NOT_TYPED;
        return set(true, now) ? Answer.SWITCHED : Answer.ALREADY;
    }

    /** Back to sight, which gives nothing away and so needs no proof. @return whether see-all was on. */
    public boolean sight(long now) {
        return set(false, now);
    }

    private boolean set(boolean all, long now) {
        if (seeAll == all) return false;
        seeAll = all;
        id = Math.max(id + 1, now);
        return true;
    }
}
