package mindcraftplus.client.motor;

import java.util.function.DoublePredicate;

/** Which height of a creature to look at, as a pitch. */
final class Heights {
    private static final int STEPS = 12;

    private Heights() {}

    /**
     * The pitch nearest to the one there is, from which nothing is in the way: over a fence, say, and not into it. It stays as it is while
     * it is free, so that the head does not nod.
     * @param now a pitch between the other two
     * @return now, when none is free
     */
    static double free(double now, double top, double bottom, DoublePredicate free) {
        if (free.test(now)) return now;
        double step = (bottom - top) / STEPS;
        for (int i = 1; i <= STEPS && step > 0; i++) {
            for (int side : new int[] {-1, 1}) {
                double pitch = now + side * i * step;
                if (pitch < top || pitch > bottom || !free.test(pitch)) continue;
                // a little further, not to look along the very edge
                double on = pitch + side * step;
                return on >= top && on <= bottom && free.test(on) ? on : pitch;
            }
        }
        // the ends themselves, which the steps may have missed
        return free.test(top) ? top : free.test(bottom) ? bottom : now;
    }
}
