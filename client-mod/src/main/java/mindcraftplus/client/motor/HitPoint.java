package mindcraftplus.client.motor;

import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.Vec3;

/**
 * Where on a creature to hit it. Nobody goes for the middle: the crosshair takes the shortest way onto the hitbox and stops a
 * little inside its edge. How far inside comes from human_limits.json.
 */
public final class HitPoint {
    private static final double LEAST = 0.02; // blocks of the hitbox left to aim at, however far inside is asked for

    private HitPoint() {}

    /**
     * @param edge how far inside to aim at one that stands still, in blocks
     * @param moving how much further for each block a tick it goes across the view
     * @param from where it is, from the eye
     * @param moves how that changes in a tick
     */
    public static double inside(double edge, double moving, Vec3 from, Vec3 moves) {
        double flat = Math.hypot(from.x, from.z);
        return edge + moving * (flat < 1e-3 ? 0 : Math.abs(from.x * moves.z - from.z * moves.x) / flat);
    }

    /** The view, as {yaw, pitch}, that is on the hitbox with the least turning. The present one when that is on it already. */
    public static double[] nearest(AABB box, Vec3 eye, double yaw, double pitch, double inside) {
        double x = room(box.getXsize(), inside);
        double y = room(box.getYsize(), inside);
        double z = room(box.getZsize(), inside);
        double minX = box.minX + x - eye.x;
        double maxX = box.maxX - x - eye.x;
        double minZ = box.minZ + z - eye.z;
        double maxZ = box.maxZ - z - eye.z;
        double toYaw = yaw;
        if (minX > 0 || maxX < 0 || minZ > 0 || maxZ < 0) { // else one stands in it
            double middle = yawTo((minX + maxX) / 2, (minZ + maxZ) / 2);
            double left = 0;
            double right = 0;
            for (double cornerX : new double[] {minX, maxX}) {
                for (double cornerZ : new double[] {minZ, maxZ}) {
                    double off = AimCurve.wrap(yawTo(cornerX, cornerZ) - middle);
                    left = Math.min(left, off);
                    right = Math.max(right, off);
                }
            }
            double off = AimCurve.wrap(yaw - middle);
            toYaw = yaw + Math.clamp(off, left, right) - off;
        }
        double away = Math.max(distance(minX, maxX, minZ, maxZ, toYaw), 1e-3);
        double highest = Math.toDegrees(Math.atan2(eye.y - (box.maxY - y), away));
        double lowest = Math.toDegrees(Math.atan2(eye.y - (box.minY + y), away));
        return new double[] {toYaw, Math.clamp(pitch, highest, lowest)};
    }

    private static double room(double size, double inside) {
        return Math.clamp(inside, 0, Math.max(size / 2 - LEAST, 0));
    }

    private static double yawTo(double x, double z) {
        return Math.toDegrees(Math.atan2(-x, z));
    }

    /** How far off the box begins in this direction, seen from above. For one that only touches it, its nearest corner. */
    private static double distance(double minX, double maxX, double minZ, double maxZ, double yaw) {
        double x = -Math.sin(Math.toRadians(yaw));
        double z = Math.cos(Math.toRadians(yaw));
        double from = Math.max(enters(minX, maxX, x), enters(minZ, maxZ, z));
        double nearest = Math.hypot(Math.clamp(0, minX, maxX), Math.clamp(0, minZ, maxZ));
        double furthest = Math.hypot(Math.max(Math.abs(minX), Math.abs(maxX)), Math.max(Math.abs(minZ), Math.abs(maxZ)));
        return Math.clamp(from, nearest, furthest);
    }

    private static double enters(double min, double max, double way) {
        if (Math.abs(way) < 1e-9) return 0;
        return Math.min(min / way, max / way);
    }
}
