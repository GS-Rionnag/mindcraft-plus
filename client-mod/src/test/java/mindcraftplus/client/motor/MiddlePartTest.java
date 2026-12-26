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

    /** As the game throws a zombie: {blocks back, blocks up} for each tick. */
    private static double nods(double[] kind, double step) {
        MiddlePart part = new MiddlePart(0.05, 0.02, 0.5);
        Stood stood = new Stood();
        double pitch = 0, high = 90, low = -90;
        for (int tick = -20; tick <= 24; tick++) {
            double at = Math.clamp(tick / 12.0, 0, 1);
            AABB it = creature(kind, 2.4 + 1.2 * Math.sin(Math.clamp(tick / 24.0, 0, 1) * Math.PI), step + 0.95 * Math.sin(at * Math.PI));
            stood.tick(it.minY);
            pitch = part.pitch(it, EYE, 0, stood.height(it.minY), pitch, tick >= 0 && tick < 22);
            if (tick < 0) continue;
            high = Math.min(high, pitch);
            low = Math.max(low, pitch);
        }
        return low - high;
    }

    @Test
    void norOnAStepAboveOrBelow() {
        for (double[] kind : new double[][] {KINDS[0], KINDS[1], KINDS[2]}) for (double step : new double[] {-1, 0, 0.5, 1}) {
            double nod = nods(kind, step);
            assertTrue(nod < 5, kind[1] + " high, " + step + " up: " + nod);
        }
    }

    @Test
    void aBlowOutOfAJumpLandsInTheMiddleTooAndTheViewGoesThereOnlyOnce() {
        Random random = new Random(1);
        double up = 0.5;
        for (double[] kind : new double[][] {KINDS[0], KINDS[1], KINDS[2]}) for (int i = 0; i < 50; i++) for (double end = 2; end <= 2.7; end += 0.1) {
            MiddlePart part = MiddlePart.any(random);
            // it walks up during the jump, and the blow falls where the eyes are half a block higher
            double start = part.falling(creature(kind, 3.6 + kind[0] / 2, 0), EYE.y + up, 3.6, 5);
            double pitch = start;
            for (double away = 3.6; away >= end; away -= 0.1) pitch = part.falling(creature(kind, away + kind[0] / 2, 0), EYE.y + up, away, pitch);
            Vec3 eye = EYE.add(0, up, 0);
            AABB it = creature(kind, end + kind[0] / 2, 0);
            Vec3 on = it.clip(eye, eye.add(Heights.way(0, pitch).scale(20))).orElseThrow();
            double height = (on.y - it.minY) / it.getYsize();
            assertTrue(height > MiddlePart.LOW - 0.01 && height < MiddlePart.HIGH + 0.06, kind[1] + " high, " + end + " blocks: at " + height);
            assertTrue(Math.abs(pitch - start) < 6, kind[1] + " high, " + end + " blocks: from " + start + " to " + pitch);
        }
    }

    @Test
    void whereItStoodIsForgottenAfterAWhile() {
        Stood stood = new Stood();
        assertEquals(70, stood.height(70));
        stood.tick(64);
        for (int i = 0; i < 15; i++) stood.tick(65);
        assertEquals(64, stood.height(0));
        stood.tick(65);
        assertEquals(65, stood.height(0));
        stood.forget();
        assertEquals(70, stood.height(70));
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
