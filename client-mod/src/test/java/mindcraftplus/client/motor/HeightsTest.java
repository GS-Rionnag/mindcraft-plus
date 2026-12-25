package mindcraftplus.client.motor;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.Vec3;
import org.junit.jupiter.api.Test;

class HeightsTest {
    @Test
    void itStaysWhileNothingIsInTheWay() {
        assertEquals(20, Heights.free(20, 10, 34, pitch -> true));
        assertEquals(20, Heights.free(20, 10, 34, pitch -> pitch <= 20));
    }

    @Test
    void itLooksOverAFence() {
        double pitch = Heights.free(34, 10, 34, at -> at < 19);
        assertTrue(pitch < 19 && pitch > 14, "just over it, and not to the top: " + pitch);
        assertEquals(pitch, Heights.free(pitch, 10, 34, at -> at < 19), "and stays there");
    }

    @Test
    void itLooksUnderACeiling() {
        double pitch = Heights.free(10, 10, 34, at -> at > 25);
        assertTrue(pitch > 25 && pitch < 30, "" + pitch);
    }

    @Test
    void aNarrowGapAtTheEndIsFound() {
        assertEquals(10, Heights.free(33, 10, 34, at -> at < 10.5));
    }

    @Test
    void withNoFreeWayItStays() {
        assertEquals(20, Heights.free(20, 10, 34, at -> false));
        assertEquals(20, Heights.free(20, 20, 20, at -> false));
    }

    /** How a creature this wide and high is looked at from this far, coming from a pitch: whether a click hits it. */
    private static boolean hitsFrom(double away, double width, double height, double from) {
        Vec3 eye = new Vec3(0, 1.62, 0);
        AABB creature = new AABB(-width / 2, 0, away - width / 2, width / 2, height, away + width / 2);
        double top = Math.toDegrees(-Math.atan2(height * 0.85 - 1.62, away));
        double bottom = Math.toDegrees(-Math.atan2(height * 0.3 - 1.62, away));
        double pitch = Heights.onto(creature, eye, 0, Math.clamp(from, top, bottom), top, bottom, 3, point -> true, way -> true);
        double down = Math.toRadians(pitch);
        return Heights.hit(creature, eye, new Vec3(0, -Math.sin(down), Math.cos(down)), 3).isPresent();
    }

    @Test
    void aFlatCreatureThatStandsStillIsHitFromWhereTheBotStops() {
        // a spider by day, seen in the game: the view stayed on its upper edge, and no blow fell
        for (double away = 1; away <= 3.25; away += 0.05) for (double from : new double[] {-20, 0, 16, 40}) {
            assertTrue(hitsFrom(away, 1.4, 0.9, from), away + " blocks, from " + from);
        }
        for (double away = 1; away <= 2.9; away += 0.05) for (double from : new double[] {-20, 0, 16, 40}) {
            assertTrue(hitsFrom(away, 0.6, 1.95, from), "a zombie, " + away + " blocks, from " + from);
        }
    }

    @Test
    void outOfReachItIsStillLookedAt() {
        AABB far = new AABB(-0.7, 0, 9.3, 0.7, 0.9, 10.7);
        assertEquals(6, Heights.onto(far, new Vec3(0, 1.62, 0), 0, 6, 4.9, 7.7, 3, point -> true, way -> true));
    }
}
