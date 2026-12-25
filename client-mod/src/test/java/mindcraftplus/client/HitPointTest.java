package mindcraftplus.client;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Random;
import mindcraftplus.client.motor.AimCurve;
import mindcraftplus.client.motor.HitPoint;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.Vec3;
import org.junit.jupiter.api.Test;

class HitPointTest {
    private static final Vec3 EYE = new Vec3(0, 1.62, 0);

    /** A husk with its feet at this place. */
    private static AABB husk(double x, double z) {
        return new AABB(x - 0.3, 0, z - 0.3, x + 0.3, 1.95, z + 0.3);
    }

    private static Vec3 view(double yaw, double pitch) {
        double y = Math.toRadians(yaw);
        double p = Math.toRadians(pitch);
        return new Vec3(-Math.sin(y) * Math.cos(p), -Math.sin(p), Math.cos(y) * Math.cos(p));
    }

    @Test
    void doesNotTurnWhenItIsOnItAlready() {
        assertArrayEquals(new double[] {3, 14}, HitPoint.nearest(husk(0, 3), EYE, 3, 14, 0.1), 1e-9);
        assertArrayEquals(new double[] {363, 14}, HitPoint.nearest(husk(0, 3), EYE, 363, 14, 0.1), 1e-9);
    }

    @Test
    void stopsAtTheNearEdgeAndNotInTheMiddle() {
        // it is to the left, 39 degrees from the way: its near side is at 34 when 0.05 blocks inside
        double[] point = HitPoint.nearest(husk(-1.9, 2.3), EYE, 0, 14, 0.05);
        double middle = Math.toDegrees(Math.atan2(1.9, 2.3));
        assertTrue(point[0] < middle - 4 && point[0] > middle - 8, "yaw " + point[0] + " of " + middle);
        assertEquals(14, point[1], 1e-9);
        // further inside when that is asked for, but never past the middle
        assertTrue(HitPoint.nearest(husk(-1.9, 2.3), EYE, 0, 14, 0.2)[0] > point[0]);
        assertEquals(middle, HitPoint.nearest(husk(-1.9, 2.3), EYE, 0, 14, 5)[0], 1);
    }

    @Test
    void theViewItGivesMeetsTheHitboxFromEverywhere() {
        Random random = new Random(3);
        for (int i = 0; i < 5000; i++) {
            double angle = random.nextDouble() * 2 * Math.PI;
            double away = 0.8 + random.nextDouble() * 3;
            AABB box = husk(Math.cos(angle) * away, Math.sin(angle) * away).move(0, random.nextDouble() * 3 - 1.5, 0);
            double yaw = random.nextDouble() * 720 - 360;
            double pitch = random.nextDouble() * 180 - 90;
            double[] to = HitPoint.nearest(box, EYE, yaw, pitch, 0.05);
            assertTrue(box.clip(EYE, EYE.add(view(to[0], to[1]).scale(8))).isPresent(), "missed " + box + " from " + yaw + ", " + pitch);
            double turn = Math.abs(to[0] - yaw);
            assertTrue(turn <= Math.abs(AimCurve.wrap(Math.toDegrees(Math.atan2(-box.getCenter().x, box.getCenter().z)) - yaw)) + 1e-9, "the long way: " + turn);
        }
    }

    @Test
    void goesFurtherInsideWhenItCrossesTheView() {
        Vec3 ahead = new Vec3(0, 0, 3);
        assertEquals(0.1, HitPoint.inside(0.1, 0.5, ahead, new Vec3(0, 0, -0.4)), 1e-9);
        assertEquals(0.25, HitPoint.inside(0.1, 0.5, ahead, new Vec3(0.3, 0, -0.4)), 1e-9);
    }
}
