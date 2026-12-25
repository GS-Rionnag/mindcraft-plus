package mindcraftplus.client.motor;

/**
 * Whether the attack button may be down for the next tick. A person holds it while the view goes over to the next block, across
 * others that are to stay: a block only breaks when the crosshair is on it for its whole breaking time. So it comes up when
 * one that is to stay would really break, and goes down only on one that is to go, for a new press also hits creatures.
 *
 * The game waits 5 ticks after a block broke, and counts them only while the button is held on a block. Nothing breaks in them.
 *
 * @param <B> a block, by its place
 */
public final class AttackHold<B> {
    /** How much of its breaking time the crosshair may be on a block that is to stay. */
    private static final double MOST = 0.5;
    private static final int PAUSE = 5;
    /** What has to be gone of a block by this count for the game to have broken it, and not somebody else. */
    private static final double BROKE = 0.75;

    private B under; // the block that got a crack last. What breaks at once does not take its place, in the game neither
    private double crack; // how much of it is gone, 1 when all
    private boolean digging; // else the game keeps the crack when the button comes up
    private int pause;

    /** The block that got a crack last, or null. */
    public B under() {
        return under;
    }

    /**
     * To be asked once before each tick of the game.
     * @param down whether the button is down now
     * @param target the block the crosshair will be on, or null for none
     * @param mayBreak whether that one is to go
     * @param speed how much of it is gone in one tick. 1 or more when it breaks at once
     * @param gone whether the one that got a crack last is not there any more
     * @param creative whether the game waits after a block that broke at once, too
     * @param creature whether a creature is under the crosshair
     */
    public boolean allows(boolean down, B target, boolean mayBreak, double speed, boolean gone, boolean creative, boolean creature) {
        if (gone) {
            if (under != null && crack >= BROKE) pause = PAUSE;
            under = null;
            digging = false;
        }
        if (!down) pause = 0;
        if (!down && (target == null || !mayBreak || creature)) {
            comesUp();
            return false;
        }
        // over air the game does not count its wait on, and the block it was on keeps its crack
        if (target == null) {
            digging = false;
            return true;
        }
        if (pause > 0) {
            pause--;
            return true;
        }
        // the first tick on a block only breaks what breaks at once
        double after = down && target.equals(under) ? crack + speed : speed >= 1 ? 1 : 0;
        if (!mayBreak && (creative || speed >= MOST || after >= MOST)) {
            comesUp();
            return false;
        }
        // after one that broke at once the game does not wait, and has not forgotten the one before
        if (speed >= 1 && !creative) return true;
        under = target;
        crack = after;
        digging = true;
        return true;
    }

    /** The button is up in the next tick. A new press does not wait. */
    public void comesUp() {
        if (digging) crack = 0;
        digging = false;
        pause = 0;
    }

    /** With another item in hand every crack begins anew. */
    public void clear() {
        under = null;
        digging = false;
        pause = 0;
    }
}
