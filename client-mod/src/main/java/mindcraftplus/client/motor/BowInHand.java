package mindcraftplus.client.motor;

/**
 * Letting go of a drawn bow shoots, at whatever is there. So wherever the button comes up without a look at that, another slot is taken
 * first. This says when. The game takes the slot before it looks at the button, in the same tick. Holds no game objects, so it can be tested alone.
 */
final class BowInHand {
    enum Do { NOTHING, PUT_AWAY, TAKE_BACK }

    private boolean drew; // the bot has a bow drawn, and not the owner
    private int slot = -1; // of the bow, put away for as long as a screen is open
    private boolean behindScreen; // it is still drawn, and no key gets through to the game
    private boolean opened; // that screen
    private int scrolledFrom = -1; // the slot of the bow, when the wheel stopped the bot

    /** Every tick while the bot plays. @param pause whether a screen was open until now, or opens in this tick. @param holds the button stays down.
     * @param selected whether another slot was asked for in this tick */
    Do tick(boolean drawn, boolean pause, boolean holds, boolean selected, int now) {
        boolean mine = drew;
        drew = drawn;
        if (selected) {
            slot = -1;
            return Do.NOTHING;
        }
        if (drawn && pause) {
            slot = now; // to go on with it when the screen is closed
            return Do.PUT_AWAY;
        }
        if (drawn && mine && !holds) return Do.PUT_AWAY;
        return slot >= 0 ? Do.TAKE_BACK : Do.NOTHING;
    }

    /** Whether the slot of the bow is still to be taken again. */
    boolean isAway() {
        return slot >= 0;
    }

    /** The slot to take again. */
    int takeBack() {
        int bow = slot;
        slot = -1;
        return bow;
    }

    /**
     * The bot stops playing. When the owner takes another slot in the same moment, that puts the bow away, and a key of ours would only take
     * them to a slot they did not ask for.
     * @return whether to put it away now
     */
    boolean stop(boolean drawn, OwnSlot own, int now) {
        slot = -1;
        boolean mine = drew && drawn;
        opened = false;
        drew = false;
        behindScreen = mine && own == OwnSlot.NONE;
        scrolledFrom = mine && own == OwnSlot.SCROLL ? now : -1;
        return behindScreen;
    }

    /** Every tick while the owner plays. A key that opens a screen, such as Escape, stops the bot, and undoes the change of the slot. @return whether to put it away now */
    boolean idle(boolean drawn, boolean screen, int now) {
        if (scrolledFrom >= 0) { // a small turn of the wheel does not change it
            boolean still = drawn && now == scrolledFrom;
            scrolledFrom = -1;
            return still;
        }
        if (!behindScreen) return false;
        if (screen) {
            opened = true;
            return false;
        }
        behindScreen = false;
        return opened && drawn;
    }
}
