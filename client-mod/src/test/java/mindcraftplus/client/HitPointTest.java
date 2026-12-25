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

    /** Its middle: from 40 to 65 percent of the height, half of the width. */
    private static AABB middle(AABB box) {
        return HitPoint.part(box, 0.4, 0.65, 0.5);
    }

    @Test
    void takesTheMiddleOfTheBody() {
        AABB part = middle(husk(2, 3));
        assertEquals(0.78, part.minY, 1e-6);
        assertEquals(1.2675, part.maxY, 1e-6);
        assertEquals(1.85, part.minX, 1e-6);
        assertEquals(2.15, part.maxX, 1e-6);
        assertEquals(3.15, part.maxZ, 1e-6);
    }

    @Test
    void doesNotTurnWhenItIsOnItAlready() {
        assertArrayEquals(new double[] {2, 14}, HitPoint.nearest(husk(0, 3), middle(husk(0, 3)), EYE, 2, 14), 1e-9);
        assertArrayEquals(new double[] {362, 14}, HitPoint.nearest(husk(0, 3), middle(husk(0, 3)), EYE, 362, 14), 1e-9);
    }

    @Test
    void neverGoesToTheHeadOrTheFeet() {
        for (double away = 1; away < 4; away += 0.5) {
            double[] above = HitPoint.nearest(husk(0, away), middle(husk(0, away)), EYE, 0, -40);
            double[] below = HitPoint.nearest(husk(0, away), middle(husk(0, away)), EYE, 0, 80);
            Vec3 high = husk(0, away).clip(EYE, EYE.add(view(above[0], above[1]).scale(8))).orElseThrow();
            Vec3 low = husk(0, away).clip(EYE, EYE.add(view(below[0], below[1]).scale(8))).orElseThrow();
            assertTrue(high.y < 1.95 * 0.66, "too high: " + high.y);
            assertTrue(low.y > 1.95 * 0.39, "too low: " + low.y);
        }
    }

    @Test
    void hitsWideOnesInTheMiddleOfTheirHeightToo() {
        AABB spider = new AABB(-0.7, 0, 1.3, 0.7, 0.9, 2.7);
        double[] to = HitPoint.nearest(spider, middle(spider), EYE, 0, 0);
        assertEquals(0.65 * 0.9, spider.clip(EYE, EYE.add(view(to[0], to[1]).scale(8))).orElseThrow().y, 0.01);
    }

    @Test
    void stopsAtTheNearSideOfTheMiddle() {
        // it is to the left, 39.6 degrees from the way
        double[] point = HitPoint.nearest(husk(-1.9, 2.3), middle(husk(-1.9, 2.3)), EYE, 0, 12);
        double center = Math.toDegrees(Math.atan2(1.9, 2.3));
        assertTrue(point[0] < center - 2 && point[0] > center - 5, "yaw " + point[0] + " of " + center);
        assertEquals(12, point[1], 1e-9);
    }

    @Test
    void theViewItGivesMeetsTheBodyFromEverywhere() {
        Random random = new Random(3);
        for (int i = 0; i < 5000; i++) {
            double angle = random.nextDouble() * 2 * Math.PI;
            double away = 0.8 + random.nextDouble() * 3;
            AABB box = husk(Math.cos(angle) * away, Math.sin(angle) * away).move(0, random.nextDouble() * 3 - 1.5, 0);
            double yaw = random.nextDouble() * 720 - 360;
            double pitch = random.nextDouble() * 180 - 90;
            double[] to = HitPoint.nearest(box, middle(box), EYE, yaw, pitch);
            assertTrue(box.clip(EYE, EYE.add(view(to[0], to[1]).scale(8))).isPresent(), "missed " + box + " from " + yaw + ", " + pitch);
            double turn = Math.abs(to[0] - yaw);
            assertTrue(turn <= Math.abs(AimCurve.wrap(Math.toDegrees(Math.atan2(-box.getCenter().x, box.getCenter().z)) - yaw)) + 1e-9, "the long way: " + turn);
        }
    }
}
