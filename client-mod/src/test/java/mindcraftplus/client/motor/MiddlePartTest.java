package mindcraftplus.client.motor;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Random;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.Vec3;
import org.junit.jupiter.api.Test;

class MiddlePartTest {
    private static final Vec3 EYE = new Vec3(0, 1.62, 0);
    /** Width and height of a zombie, creeper, cow, spider, chicken, baby zombie and enderman. */
    private static final double[][] KINDS = {{0.6, 1.95}, {0.6, 1.7}, {0.9, 1.4}, {1.4, 0.9}, {0.4, 0.7}, {0.3, 0.975}, {0.6, 2.9}};

    private static AABB creature(double[] kind, double away, double up) {
        return new AABB(-kind[0] / 2, up, away - kind[0] / 2, kind[0] / 2, up + kind[1], away + kind[0] / 2);
    }

    /** Which part of its height the view meets it at, from its feet. */
    private static double height(AABB creature, double yaw, double pitch) {
        Vec3 on = creature.clip(EYE, EYE.add(Heights.way(yaw, pitch).scale(20))).orElseThrow();
        return (on.y - creature.minY) / creature.getYsize();
    }

    @Test
    void aBlowLandsInTheMiddleOfTheBodyFromWhereverTheViewComes() {
        Random random = new Random(1);
        for (double[] kind : KINDS) for (double away = 1.2; away <= 3; away += 0.1) for (double from : new double[] {-40, 0, 25, 80}) for (double side : new double[] {-60, 0, 60}) {
            AABB it = creature(kind, away, 0);
            MiddlePart part = MiddlePart.any(random);
            double yaw = part.yaw(it, EYE, 0, side);
            double pitch = part.pitch(it, EYE, yaw, 0, from, false);
            String what = kind[1] + " high, " + away + " blocks, from " + from;
            double height = height(it, yaw, pitch);
            assertTrue(height > MiddlePart.LOW - 0.01 && height < MiddlePart.HIGH + 0.01, what + ": at " + height);
            double aside = Math.tan(Math.toRadians(yaw)) * (away - kind[0] / 2);
            assertTrue(Math.abs(aside) <= kind[0] / 4, what + ": " + aside + " aside");
            // unless it is out of reach a click counts, for a very near flat one a little beside that
            double[] body = Heights.of(it, EYE, yaw, 0.3, 0.85);
            double click = Heights.onto(it, EYE, yaw, pitch, body[0], body[1], 3, point -> true, way -> true);
            if (away - kind[0] / 2 < 2.3) assertTrue(Heights.hits(it, EYE, yaw, click, 3, point -> true, way -> true), what + ": no click counts");
            if (away - kind[0] / 2 < 2.3 && away - kind[0] / 2 > 0.8) assertEquals(pitch, click, what);
        }
    }

    @Test
    void theViewStaysWhileItIsInThatPart() {
        MiddlePart part = new MiddlePart(0.05, 0.02, 0.5);
        AABB it = creature(KINDS[0], 2.5, 0);
        double pitch = part.pitch(it, EYE, 0, 0, -5, false);
        assertEquals(pitch, part.pitch(it, EYE, 0, 0, pitch, false));
        assertEquals(pitch + 2, part.pitch(it, EYE, 0, 0, pitch + 2, false));
        double yaw = part.yaw(it, EYE, 0, 30);
        assertTrue(yaw > 0, "not to the very middle: " + yaw);
        assertEquals(yaw, part.yaw(it, EYE, 0, yaw), 1e-9);
        assertEquals(360 + yaw, part.yaw(it, EYE, 0, 390), 1e-9);
    }

    @Test
    void theViewSinksWhileItComesNearer() {
        MiddlePart part = new MiddlePart(0.05, 0.02, 0.5);
        for (double[] kind : KINDS) {
            double pitch = part.pitch(creature(kind, 12, 0), EYE, 0, 0, 0, true);
            double lowest = pitch;
            for (double away = 12; away > 1.2; away -= 0.05) {
                AABB it = creature(kind, away, 0);
                double next = part.pitch(it, EYE, 0, 0, pitch, !Heights.near(it, EYE, 3));
                lowest = Math.max(lowest, next);
                // it goes ahead of a quick one, and so a little too far
                assertTrue(next >= lowest - 2.5 || kind[1] > 2.5, kind[1] + " high, " + away + " blocks: up from " + lowest + " to " + next);
                assertTrue(Math.abs(next - pitch) < 5, kind[1] + " high, " + away + " blocks: from " + pitch + " to " + next);
                pitch = next;
            }
        }
    }

    @Test
    void aBlowThatThrowsItBackDoesNotMakeTheHeadNod() {
        MiddlePart part = new MiddlePart(0.05, 0.02, 0.5);
        for (double[] kind : new double[][] {KINDS[0], KINDS[1]}) {
            double before = part.pitch(creature(kind, 2.4, 0), EYE, 0, 0, 0, false);
            double pitch = before;
            // as seen in the game: up to 4.5 blocks off and 0.4 up, and back again
            for (double at = 0; at <= 1; at += 0.05) {
                AABB it = creature(kind, 2.4 + 2.1 * Math.sin(at * Math.PI), Math.max(0, 0.4 * Math.sin(at * 2 * Math.PI)));
                pitch = part.pitch(it, EYE, 0, 0, pitch, !Heights.near(it, EYE, 3));
                assertEquals(before, pitch, 3, kind[1] + " high, at " + at);
            }
        }
    }

    @Test
    void theViewIsLowBeforeAQuickOneIsThere() {
        // a spider that runs in: a tick before it can be hit, the view that has kept up is at its middle where it is a tick later
        MiddlePart part = new MiddlePart(0.05, 0.02, 0.5);
        AABB out = creature(KINDS[3], 3.65, 0);
        double pitch = part.pitch(out, EYE, 0, 0, 0, true);
        double height = height(creature(KINDS[3], 3, 0), 0, pitch);
        assertTrue(height < MiddlePart.HIGH + 0.06 && height > 0.3, "at " + height);
        assertTrue(MiddlePart.isOn(out, new Vec3(0, 0.45, 3)));
        assertTrue(!MiddlePart.isOn(out, new Vec3(0, 0.75, 3)));
    }

    @Test
    void theViewFollowsOneThatFliesUpOnlyWhenABlowIsDue() {
        MiddlePart part = new MiddlePart(0.05, 0.02, 0.5);
        AABB up = creature(KINDS[3], 2.5, 0.9);
        assertEquals(28, part.pitch(up, EYE, 0, 0, 28, true));
        assertTrue(part.pitch(up, EYE, 0, 0, 28, false) < 12);
    }

    @Test
    void oneOnAPillarIsLookedAtWhereItIs() {
        AABB up = creature(KINDS[0], 5, 3);
        double pitch = new MiddlePart(0, 0, 0).pitch(up, EYE, 0, 0, -90, true);
        assertTrue(pitch < -20, "" + pitch);
    }
}
