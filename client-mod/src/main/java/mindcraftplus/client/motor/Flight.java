package mindcraftplus.client.motor;

/** How an arrow flies, in numbers only: along a flat distance and a height. */
public final class Flight {
    private static final double DRAG = 0.99;
    private static final double GRAVITY = 0.05; // blocks per tick, each tick
    private static final int LONGEST = 100; // ticks

    private Flight() {}

    /** @param pitch in degrees as the game has it, negative upwards. @param ticks until it is there */
    public record Shot(double pitch, double ticks) {}

    /** Where an arrow is as it passes a flat distance: {height over where it left, ticks}, or null when it never gets there. */
    public static double[] at(double speed, double pitch, double flat) {
        double along = speed * Math.cos(Math.toRadians(pitch));
        double up = -speed * Math.sin(Math.toRadians(pitch));
        double x = 0;
        double y = 0;
        for (int tick = 0; tick < LONGEST; tick++) {
            if (x + along >= flat) {
                double part = along == 0 ? 0 : (flat - x) / along;
                return new double[] {y + up * part, tick + part};
            }
            x += along;
            y += up;
            along *= DRAG;
            up = up * DRAG - GRAVITY;
        }
        return null;
    }

    /** The flat way to hit a point this far and this much higher, or null when it is out of range. */
    public static Shot aim(double speed, double flat, double height) {
        double straight = -Math.toDegrees(Math.atan2(height, flat));
        double low = straight; // too low an arc, since it falls on the way
        double high = (straight - 90) / 2; // which reaches the furthest. Steeper it comes down again too soon
        double[] best = at(speed, high, flat);
        if (best == null || best[0] < height) return null;
        for (int i = 0; i < 24; i++) {
            double middle = (low + high) / 2;
            double[] there = at(speed, middle, flat);
            if (there == null || there[0] < height) low = middle;
            else high = middle;
        }
        return new Shot(high, at(speed, high, flat)[1]);
    }
}
