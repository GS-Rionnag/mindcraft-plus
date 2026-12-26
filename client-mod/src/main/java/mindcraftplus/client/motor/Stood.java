package mindcraftplus.client.motor;

import java.util.ArrayDeque;

/** The height a creature stood at last. A blow throws it up for about 12 ticks, and then it is down there again, on a step above the player too. */
final class Stood {
    private static final int TICKS = 16;

    private final ArrayDeque<Double> heights = new ArrayDeque<>();

    /** To be called every tick in which it is seen, with the height of its feet. */
    void tick(double height) {
        heights.addLast(height);
        if (heights.size() > TICKS) heights.removeFirst();
    }

    /** For another creature, or after a time in which this one was not seen. */
    void forget() {
        heights.clear();
    }

    /** @param otherwise what to give when it was not seen yet */
    double height(double otherwise) {
        return heights.stream().min(Double::compare).orElse(otherwise);
    }
}
