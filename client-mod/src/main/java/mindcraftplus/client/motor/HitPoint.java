package mindcraftplus.client.motor;

import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.Vec3;

/**
 * Where on a creature to hit it. A person takes a safe spot around the middle of the body, not the tip of the head nor the very
 * edge, and goes there by the shortest way. How much of the body that is comes from human_limits.json.
 */
public final class HitPoint {
    private HitPoint() {}

    /**
     * The middle part of a hitbox. Take it anew with the same numbers while one blow lasts, and with others for the next.
     *
     * @param from the lowest height, as a part of the hitbox: 0 is at the feet, 1 on top
     * @param to the greatest height
     * @param width how much of the width, around the middle
     */
    public static AABB part(AABB box, double from, double to, double width) {
        double beside = (1 - Math.clamp(width, 0.02, 1)) / 2;
        double low = Math.clamp(from, 0, 1);
        double high = Math.clamp(to, low, 1);
        double x = box.getXsize() * beside;
        double z = box.getZsize() * beside;
        return new AABB(box.minX + x, box.minY + box.getYsize() * low, box.minZ + z, box.maxX - x, box.minY + box.getYsize() * high, box.maxZ - z);
    }

    /**
     * The view, as {yaw, pitch}, that is on this part of a hitbox with the least turning. The present one when that is on it already.
     * The heights are those at which the view meets the hitbox: it goes down, so on a wide creature it comes in well above where it
     * would meet a part in the middle.
     */
    public static double[] nearest(AABB box, AABB part, Vec3 eye, double yaw, double pitch) {
        double minX = part.minX - eye.x;
        double maxX = part.maxX - eye.x;
        double minZ = part.minZ - eye.z;
        double maxZ = part.maxZ - eye.z;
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
        double away = Math.max(distance(box.minX - eye.x, box.maxX - eye.x, box.minZ - eye.z, box.maxZ - eye.z, toYaw), 1e-3);
        double highest = Math.toDegrees(Math.atan2(eye.y - part.maxY, away));
        double lowest = Math.toDegrees(Math.atan2(eye.y - part.minY, away));
        return new double[] {toYaw, Math.clamp(pitch, highest, lowest)};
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
