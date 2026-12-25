package mindcraftplus.client.motor;

import java.util.Optional;
import java.util.function.DoublePredicate;
import java.util.function.Predicate;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.Vec3;

/** Which height of a creature to look at, as a pitch. */
final class Heights {
    private static final int STEPS = 12;
    private static final double INSIDE = 0.1; // blocks within the edge of a creature and of the reach, for a click to count
    private static final double PAST = 2; // blocks behind its middle that are looked at

    private Heights() {}

    /** Where a click along this way hits a creature, well inside it and within reach. */
    static Optional<Vec3> hit(AABB creature, Vec3 eye, Vec3 way, double reach) {
        return creature.inflate(-INSIDE).clip(eye, eye.add(way.scale(reach - INSIDE)));
    }

    /**
     * The pitch to look at a creature with. From some it can be hit, and from others not: over a flat one, such as a spider, the view meets
     * it only behind its edge, where it is out of reach already. So one that hits comes first, and then one from which it is seen.
     * @param now a pitch between the other two
     * @param open whether nothing is in the way to a point on it
     * @param away whether one may look there at all
     */
    static double onto(AABB creature, Vec3 eye, double now, double top, double bottom, double reach, Predicate<Vec3> open, Predicate<Vec3> away) {
        Vec3 middle = creature.getCenter();
        Vec3 flat = new Vec3(middle.x - eye.x, 0, middle.z - eye.z);
        double far = flat.length() + PAST;
        Vec3 to = flat.normalize();
        DoublePredicate hits = pitch -> {
            Vec3 way = way(to, pitch);
            return away.test(way) && hit(creature, eye, way, reach).map(open::test).orElse(false);
        };
        double pitch = free(now, top, bottom, hits);
        if (hits.test(pitch)) return pitch;
        return free(now, top, bottom, at -> {
            Vec3 way = way(to, at);
            return away.test(way) && (creature.contains(eye) || creature.clip(eye, eye.add(way.scale(far))).map(open::test).orElse(false));
        });
    }

    private static Vec3 way(Vec3 flat, double pitch) {
        double down = Math.toRadians(pitch);
        return new Vec3(flat.x * Math.cos(down), -Math.sin(down), flat.z * Math.cos(down));
    }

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
