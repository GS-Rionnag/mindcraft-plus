package mindcraftplus.client.motor;

/** Whether the player falls, and whether it is down again in the coming tick. */
final class Jump {
    private static final double PULL = 0.08; // blocks a tick that a fall gets faster by, each tick
    private static final double DRAG = 0.98;

    private double ground;
    private double height;
    private double was;

    /** To be called every tick. */
    void tick(double height, boolean on_ground) {
        was = this.height;
        this.height = height;
        if (on_ground) ground = height;
    }

    /** The height it stood at last. */
    double ground() {
        return ground;
    }

    boolean falls() {
        return height < was;
    }

    /** Whether the server has it on the ground when a click of now gets there. A sword sweeps then, and nothing falls out of a jump. */
    boolean lands() {
        return falls() && height + (height - was - PULL) * DRAG <= ground + 0.01;
    }
}
