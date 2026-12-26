package mindcraftplus.client.motor;

import java.util.Optional;
import java.util.function.DoublePredicate;
import java.util.function.Predicate;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.Vec3;

/** Which height of a creature to look at, as a pitch. */
final class Heights {
    private static final int STEPS = 12;
    static final double INSIDE = 0.1; // blocks within the edge of a creature and of the reach, for a click to count
    private static final double EDGE = 0.15; // blocks
    private static final double PAST = 2; // blocks behind its middle that are looked at

    private Heights() {}

    /** The pitches to two heights of the front of a creature, given as parts of its height: {upper, lower}. */
    static double[] of(AABB creature, Vec3 eye, double yaw, double low, double high) {
        double front = front(creature, eye, yaw);
        return new double[] {pitch(creature.minY + creature.getYsize() * high - eye.y, front), pitch(creature.minY + creature.getYsize() * low - eye.y, front)};
    }

    /**
     * The pitches between which a click may hit it at all: from its top at the far side, which one sees from above, to its feet at the front.
     * Behind a fence, high up or under a ledge only a little of that is free.
     */
    static double[] whole(AABB creature, Vec3 eye, double yaw) {
        double front = front(creature, eye, yaw);
        double up = creature.maxY - EDGE - eye.y;
        double back = front + Math.min(creature.getXsize(), creature.getZsize());
        return new double[] {Math.min(pitch(up, front), pitch(up, back)), pitch(creature.minY + EDGE - eye.y, front)};
    }

    /** The direction to a point, or the other one when that is straight above or below. */
    static double yaw(Vec3 eye, Vec3 to, double otherwise) {
        return Math.hypot(to.x - eye.x, to.z - eye.z) < 1e-3 ? otherwise : Math.toDegrees(Math.atan2(eye.x - to.x, to.z - eye.z));
    }

    static double pitch(double up, double away) {
        return Math.toDegrees(-Math.atan2(up, away));
    }

    /** How far off its side is, over the ground, where a view in this direction meets it. By how far off its middle is, a click would land too high. */
    static double front(AABB creature, Vec3 eye, double yaw) {
        Vec3 middle = creature.getCenter();
        Vec3 level = new Vec3(eye.x, middle.y, eye.z);
        double far = level.distanceTo(middle);
        double front = creature.contains(level) ? 0 : creature.clip(level, level.add(way(yaw, 0).scale(far + PAST))).map(level::distanceTo).orElse(far);
        return Math.max(front, 0.3);
    }

    static boolean near(AABB creature, Vec3 eye, double reach) {
        return creature.distanceToSqr(eye) < (reach - INSIDE) * (reach - INSIDE);
    }

    /** Where a click along this way hits a creature, well inside it and within reach. */
    static Optional<Vec3> hit(AABB creature, Vec3 eye, Vec3 way, double reach) {
        return creature.inflate(-INSIDE).clip(eye, eye.add(way.scale(reach - INSIDE)));
    }

    /**
     * The pitch to look at a creature with. From some it can be hit, and from others not: over a flat one, such as a spider, the view meets
     * it only behind its edge, where it is out of reach already. So one that hits comes first, and then one from which it is seen.
     * @param yaw the direction to look at it in
     * @param now a pitch between the other two
     * @param open whether nothing is in the way to a point on it
     * @param away whether one may look there at all
     */
    static double onto(AABB creature, Vec3 eye, double yaw, double now, double top, double bottom, double reach, Predicate<Vec3> open, Predicate<Vec3> away) {
        double far = creature.getCenter().distanceTo(eye) + PAST;
        DoublePredicate hits = pitch -> hits(creature, eye, yaw, pitch, reach, open, away);
        double pitch = free(now, top, bottom, hits);
        if (hits.test(pitch)) return pitch;
        return free(now, top, bottom, at -> {
            Vec3 way = way(yaw, at);
            return away.test(way) && (creature.contains(eye) || creature.clip(eye, eye.add(way.scale(far))).map(open::test).orElse(false));
        });
    }

    static boolean hits(AABB creature, Vec3 eye, double yaw, double pitch, double reach, Predicate<Vec3> open, Predicate<Vec3> away) {
        Vec3 way = way(yaw, pitch);
        return away.test(way) && hit(creature, eye, way, reach).map(open::test).orElse(false);
    }

    static Vec3 way(double yaw, double pitch) {
        double side = Math.toRadians(yaw);
        double down = Math.toRadians(pitch);
        return new Vec3(-Math.sin(side) * Math.cos(down), -Math.sin(down), Math.cos(side) * Math.cos(down));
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
