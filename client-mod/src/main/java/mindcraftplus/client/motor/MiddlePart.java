package mindcraftplus.client.motor;

import java.util.Random;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.Vec3;

/**
 * The part of a creature to aim at: the middle of its body, where a blow is sure to land. The view goes into it by the shortest way and stays
 * where it is while it is inside, so the hand has little to do and the head does not nod.
 * @param upper how much lower than HIGH it ends, as a part of the height
 * @param lower how much higher than LOW it begins
 * @param side how much narrower than SIDE it is, from 0 to 1. All three are others with each creature and each blow
 */
record MiddlePart(double upper, double lower, double side) {
    static final double LOW = 0.4; // of its height
    static final double HIGH = 0.65;
    private static final double SIDE = 0.55; // of what a click counts on to each side of the middle
    private static final double COMES = 2; // blocks off that one which was knocked back will be again
    private static final double HOP = 1.25; // blocks
    private static final double SOON = 5; // blocks off from which one is about to be there
    private static final double REACH = 2.9;
    private static final double FALLS_FROM = 2.5; // blocks off at which a blow out of a jump falls
    private static final double FALLS_ON = 0.58; // of its height, at most: the hand comes there late, and so a little high
    private static final double HITS = 2.3; // blocks off at which a quick one is hit
    private static final double ROOM = 0.06; // of its height beside the part, where a blow is good enough

    static MiddlePart any(Random random) {
        return new MiddlePart(random.nextDouble() * 0.1, random.nextDouble() * 0.05, random.nextDouble() * 0.5);
    }

    /**
     * The pitch to look at it with.
     * @param yaw the direction to look at it in, now
     * @param ground the height the creature stood at last
     * @param now the pitch there is
     * @param waits whether no blow is due, or it is out of reach. A blow throws a creature back and into the air, and it comes again: a view that went along would
     *     go up and down with each blow. So then it may stay where the creature will be too
     */
    double pitch(AABB creature, Vec3 eye, double yaw, double ground, double now, boolean waits) {
        double[] part = Heights.of(creature, eye, yaw, LOW + lower, HIGH - upper);
        if (waits) {
            double up = creature.minY - ground;
            AABB lands = up > 0 && up < HOP ? creature.move(0, -up, 0) : creature;
            double[] there = Heights.of(lands, eye, yaw, LOW + lower, HIGH - upper);
            double comes = Math.min(Heights.front(creature, eye, yaw), COMES);
            double front = Heights.front(creature, eye, yaw);
            // a quick one is there before the view could sink to it, so that goes ahead of it
            double ahead = front < SOON ? Math.max(HITS, SOON - (SOON - front) * (SOON - HITS) / (SOON - REACH)) : front;
            part[0] = Heights.pitch(lands.minY + lands.getYsize() * (HIGH - upper) - eye.y, ahead);
            part[1] = Math.max(Math.max(part[1], there[1]), Heights.pitch(lands.minY + lands.getYsize() * (LOW + lower) - eye.y, comes));
            part[1] = Math.max(part[0], part[1]);
        }
        return Math.clamp(now, part[0], part[1]);
    }

    /**
     * The pitch for a blow out of a jump, for the whole of the jump: it goes there once, and the creature comes nearer meanwhile.
     * @param eye the height of the eyes when the blow falls
     * @param front how far off it is now
     */
    double falling(AABB creature, double eye, double front, double now) {
        double away = Math.min(front, FALLS_FROM);
        double upper = Heights.pitch(creature.minY + creature.getYsize() * (FALLS_ON - upper()) - eye, away);
        return Math.clamp(now, upper, Math.max(upper, Heights.pitch(creature.minY + creature.getYsize() * LOW - eye, away)));
    }

    static boolean isOn(AABB creature, Vec3 point) {
        double height = (point.y - creature.minY) / creature.getYsize();
        return height > LOW - ROOM && height < HIGH + ROOM;
    }

    /** The direction to look at it in, when its middle is in that one. */
    double yaw(AABB creature, Vec3 eye, double middle, double now) {
        double from = Heights.yaw(eye, creature.getCenter(), middle);
        double half = Math.max(creature.getXsize() / 2 - Heights.INSIDE, 0) * SIDE * (1 - side);
        double most = Math.toDegrees(Math.atan2(half, Heights.front(creature, eye, from)));
        double off = AimCurve.wrap(now - middle);
        return now + Math.clamp(off, -most, most) - off;
    }

    /** How far off the view may come to rest, in degrees. */
    static double size(AABB creature, Vec3 eye, boolean near) {
        double blocks = near ? Math.min(creature.getXsize(), creature.getYsize()) / 10 : creature.getXsize() / 4;
        return Math.toDegrees(Math.atan2(blocks, Heights.front(creature, eye, Heights.yaw(eye, creature.getCenter(), 0))));
    }
}
