package mindcraftplus.client;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Random;
import mindcraftplus.client.motor.AimCurve;
import mindcraftplus.client.motor.LookRound;
import org.junit.jupiter.api.Test;

class LookRoundTest {
    private static final double DEGREES_PER_PIXEL = 0.15;
    private static final int[] RATES = {10, 30, 60, 144, 240};

    private static LookRound.Round how(double turn) {
        return new LookRound.Round(turn, 10, 270, 0.12, 3, 0.25, 0.38);
    }

    /** A head that is turned by the mouse, and what it did. */
    private static final class Head {
        final LookRound look;
        final double frame;
        double yaw = 170; // over the seam at 180 on the way
        double pitch = 0;
        double speed;

        Head(long seed, int fps, double turn) {
            look = new LookRound(new Random(seed));
            frame = 1.0 / fps;
            look.begin(how(turn));
        }

        void move(int[] pixels) {
            yaw += pixels[0] * DEGREES_PER_PIXEL;
            pitch += pixels[1] * DEGREES_PER_PIXEL;
            speed = pixels[0] * DEGREES_PER_PIXEL / frame;
        }

        void round() {
            move(look.frame(AimCurve.wrap(yaw), pitch, frame, DEGREES_PER_PIXEL));
        }
    }

    @Test
    void goesRoundOnceWithoutAStop() {
        for (int fps : RATES) {
            for (long seed = 0; seed < 50; seed++) {
                for (double turn : new double[] {300, -300}) {
                    Head head = new Head(seed, fps, turn);
                    double time = 0;
                    double top = 0;
                    for (; head.look.moves() && time < 5; time += head.frame) {
                        double before = head.yaw;
                        head.round();
                        double done = Math.abs(head.yaw - 170);
                        assertTrue((head.yaw - before) * turn >= 0, "went back at " + fps);
                        if (done > 40 && done < 230) assertTrue(Math.abs(head.speed) > 180, "slow on the way: " + head.speed);
                        top = Math.max(top, Math.abs(head.speed));
                    }
                    assertEquals(170 + turn, head.yaw, 1.5);
                    assertEquals(10, head.pitch, 1);
                    assertTrue(time > 1 && time < 1.9, "took " + time + " at " + fps);
                    assertTrue(top < 270 * 1.12 + 10 + DEGREES_PER_PIXEL * fps, "speed " + top);
                }
            }
        }
    }

    @Test
    void turnsOntoAThingOutOfTheMovement() {
        for (int fps : new int[] {30, 60, 240}) {
            for (long seed = 0; seed < 20; seed++) {
                for (double after = 0.05; after < 1; after += 0.05) {
                    for (double ahead : new double[] {-40, -10, 0, 15, 50, 110}) {
                        Head head = new Head(seed, fps, 300);
                        double time = 0;
                        for (; time < after; time += head.frame) head.round();
                        double target = head.yaw + ahead;
                        double past = 0;
                        int turns = 0;
                        double last = 1;
                        double landing = 0;
                        for (; head.look.moves() && landing < 3; landing += head.frame) {
                            head.move(head.look.land(AimCurve.wrap(head.yaw), head.pitch, AimCurve.wrap(target), 20, head.frame, DEGREES_PER_PIXEL));
                            past = Math.max(past, head.yaw - Math.max(target, target - ahead));
                            if (head.speed * last < 0) turns++;
                            if (head.speed != 0) last = head.speed;
                        }
                        String what = ahead + " ahead after " + after + " s at " + fps + " fps";
                        assertEquals(target, head.yaw, 1, what);
                        assertEquals(20, head.pitch, 1, what);
                        assertTrue(landing < 1, "took " + landing + ": " + what);
                        assertTrue(past < 32, "past by " + past + ": " + what);
                        assertTrue(past < 10 || ahead < 50, "past by " + past + ": " + what);
                        assertTrue(turns <= 1, turns + " changes of direction: " + what);
                    }
                }
            }
        }
    }

    @Test
    void brakesHarderRatherThanRunPastWhatIsCloseAhead() {
        for (int fps : new int[] {30, 60, 240}) {
            for (double ahead = 23; ahead <= 60; ahead += 3) {
                Head head = new Head(4, fps, 300);
                for (double time = 0; time < 0.6; time += head.frame) head.round();
                double target = head.yaw + ahead;
                double past = 0;
                double time = 0;
                for (; head.look.moves() && time < 2; time += head.frame) {
                    head.move(head.look.land(AimCurve.wrap(head.yaw), head.pitch, AimCurve.wrap(target), 10, head.frame, DEGREES_PER_PIXEL));
                    past = Math.max(past, head.yaw - target);
                }
                assertEquals(target, head.yaw, 1);
                assertTrue(past < 2, "past by " + past + " with " + ahead + " ahead at " + fps);
                assertTrue(time > 0.15, "a jolt: " + time);
            }
        }
    }

    @Test
    void comesToRestBesideAThingWithoutTurningBack() {
        for (int fps : new int[] {30, 60, 144}) {
            for (double way : new double[] {1, -1}) {
                for (double after = 0.05; after < 1; after += 0.05) {
                    for (double off = -30; off <= 120; off += 5) {
                        Head head = new Head(7, fps, way * 300);
                        double time = 0;
                        for (; time < after; time += head.frame) head.round();
                        double thing = head.yaw + way * off;
                        double speed = Math.abs(head.speed);
                        double rest = head.yaw + AimCurve.wrap(head.look.beside(AimCurve.wrap(head.yaw), AimCurve.wrap(thing), 29, 34) - AimCurve.wrap(head.yaw));
                        double furthest = head.yaw * way;
                        for (time = 0; head.look.moves() && time < 3; time += head.frame) {
                            head.move(head.look.land(AimCurve.wrap(head.yaw), head.pitch, AimCurve.wrap(rest), 10, head.frame, DEGREES_PER_PIXEL));
                            furthest = Math.max(furthest, head.yaw * way);
                        }
                        String what = off + " ahead after " + after + " s, way " + way + " at " + fps + " fps";
                        double lies = (thing - head.yaw) * way; // on the side it turned to when above 0
                        assertTrue(lies < 31 && lies > -36, "lies " + lies + ": " + what);
                        if (lies > -33) assertTrue(furthest - head.yaw * way < 2, "turned back " + (furthest - head.yaw * way) + ": " + what);
                        if (off > 29 + 0.42 * speed * 0.38) assertEquals(29, lies, 1.5, what);
                    }
                }
            }
        }
    }

    @Test
    void whatIsWellInViewDoesNotMoveAHeadThatStands() {
        LookRound look = new LookRound(new Random(1));
        for (double off = -28; off <= 28; off += 4) assertEquals(100, look.beside(100, 100 + off, 29, 34), 1e-9);
        assertEquals(121, look.beside(100, 150, 29, 34), 1e-9);
        assertEquals(79, look.beside(100, 50, 29, 34), 1e-9);
    }

    @Test
    void goesBackForWhatIsFarBehindNoFasterThanItLookedRound() {
        for (double behind = 30; behind < 175; behind += 10) {
            Head head = new Head(5, 60, 300);
            for (int i = 0; i < 40; i++) head.round();
            double target = head.yaw - behind;
            for (double time = 0; head.look.moves() && time < 3; time += head.frame) {
                head.move(head.look.land(AimCurve.wrap(head.yaw), head.pitch, AimCurve.wrap(target), 10, head.frame, DEGREES_PER_PIXEL));
                assertTrue(Math.abs(head.speed) < 360, "speed " + head.speed + " for " + behind + " behind");
            }
            assertEquals(0, AimCurve.wrap(target - head.yaw), 1);
        }
    }

    @Test
    void aTargetThatStepsAsideDoesNotJerkIt() {
        for (double when = 0.02; when < 0.4; when += 0.02) {
            for (double step : new double[] {-6, -2, 0.7, 3, 12}) {
                Head head = new Head(3, 60, 300);
                for (int i = 0; i < 40; i++) head.round();
                double target = head.yaw + 5;
                for (double time = 0; head.look.moves() && time < 2; time += head.frame) {
                    head.move(head.look.land(AimCurve.wrap(head.yaw), head.pitch, AimCurve.wrap(target + (time > when ? step : 0)), 20, head.frame, DEGREES_PER_PIXEL));
                    assertTrue(Math.abs(head.speed) < 310, "speed " + head.speed + " after a step of " + step + " at " + when);
                }
                assertFalse(head.look.moves());
            }
        }
    }

    @Test
    void waitsWhileChatIsOpenAndThenDoesTheRest() {
        Head head = new Head(1, 60, 300);
        for (int i = 0; i < 30; i++) head.round();
        head.look.rest();
        head.yaw += 25; // the server turned the player meanwhile, which is no part of the way
        double begun = head.yaw;
        head.round();
        assertTrue(Math.abs(head.yaw - begun) < 1, "it has to speed up again");
        for (int i = 0; i < 300 && head.look.moves(); i++) head.round();
        assertEquals(170 + 325, head.yaw, 6); // what it moved in the frame before chat opened is not counted
    }

    @Test
    void stopIsAtOnceAndForGood() {
        Head head = new Head(1, 60, 300);
        for (int i = 0; i < 30; i++) head.round();
        head.look.stop();
        assertFalse(head.look.moves());
    }
}
