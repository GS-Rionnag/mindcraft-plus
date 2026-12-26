package mindcraftplus.client.motor;

/** Whether the player falls, and whether it is about to be down again. */
final class Jump {
    private static final double PULL = 0.08; // blocks a tick that a fall gets faster by, each tick
    private static final double DRAG = 0.98;
    private static final double RISE = 0.42; // blocks a jump goes up in its first tick

    private double ground;
    private double height;
    private double was;
    private double rise; // blocks it goes up in the coming tick, with nothing over it
    private boolean stopped;
    private boolean pressed; // the key for it, on the ground
    private boolean own;

    /**
     * To be called every tick.
     * @param key whether the key to jump is down
     */
    void tick(double height, boolean on_ground, boolean key) {
        was = this.height;
        this.height = height;
        if (on_ground) {
            ground = height;
            rise = RISE;
            pressed = key;
            own = stopped = false;
            return;
        }
        own |= pressed || key && was == ground && height > ground;
        pressed = false;
        stopped = own && rise > 0 && height - was < rise - 0.01;
        rise = stopped ? 0 : next(height - was);
    }

    private static double next(double speed) {
        return (speed - PULL) * DRAG;
    }

    /** The height it stood at last. */
    double ground() {
        return ground;
    }

    /** Whether the player jumped, and was not thrown up by a blow, rides, floats or flies. Those have no way down to wait for. */
    boolean own() {
        return own;
    }

    boolean falls() {
        return height < was;
    }

    /** Whether the head met a ceiling just now. From there on it falls, and under a low one there is hardly a tick of that. */
    boolean stopped() {
        return stopped;
    }

    /**
     * Whether the server may have it on the ground when a click of now gets there: it can be a step of the fall ahead. A sword sweeps then, and
     * nothing falls out of a jump.
     * @param floor the height of what is below it now, which may be higher than where it jumped
     */
    boolean lands(double floor) {
        return falls() && height + next(next(height - was)) <= Math.max(ground, floor) + 0.01;
    }
}
