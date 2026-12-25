package mindcraftplus.client.screen;

import java.util.Random;

/**
 * The way of the cursor from one place to another, as a hand moves a mouse: it speeds up and slows down, takes a little
 * longer over a long way, and is slightly bent. The end may move while it is under way, as when the window is resized.
 */
public final class CursorPath {
    private static final double SHORTEST = 0.07;
    private static final double PER_DOUBLING = 0.045;
    private static final double SLOT = 16;

    private final double fromX;
    private final double fromY;
    private final double seconds;
    private final double bend;

    /** @param away how far it is, in the units of the screen, where a slot is 16 wide */
    public CursorPath(double fromX, double fromY, double away, Random random) {
        this.fromX = fromX;
        this.fromY = fromY;
        // Fitts's law: the time grows with the logarithm of the distance over the size of what is aimed at
        double doublings = Math.log(away / SLOT + 1) / Math.log(2);
        seconds = (SHORTEST + PER_DOUBLING * doublings) * (0.85 + 0.4 * random.nextDouble());
        bend = (random.nextDouble() - 0.5) * 0.16;
    }

    public double seconds() {
        return seconds;
    }

    /** Where the cursor is some seconds after it set off: {x, y}. */
    public double[] at(double time, double toX, double toY) {
        double t = Math.clamp(time / seconds, 0, 1);
        double part = t * t * t * (10 - 15 * t + 6 * t * t); // the least jerky way to go from rest to rest
        double aside = bend * Math.sin(Math.PI * part);
        double dx = toX - fromX;
        double dy = toY - fromY;
        return new double[] {fromX + dx * part - dy * aside, fromY + dy * part + dx * aside};
    }
}
