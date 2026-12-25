package mindcraftplus.client;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayDeque;
import java.util.Random;
import mindcraftplus.client.motor.AimCurve;
import org.junit.jupiter.api.Test;

class AimCurveTest {
    private static final double DEGREES_PER_PIXEL = 0.15;
    private static final double SIZE = 1.4; // a tenth of a block, four blocks away

    /** Turns to the target and returns {seconds taken, top speed, furthest past the target}. */
    private static double[] turn(long seed, double from, double to, double frame) {
        AimCurve curve = new AimCurve(new Random(seed));
        double yaw = from;
        double pitch = 30;
        double top = 0;
        double past = 0;
        double way = AimCurve.wrap(to - from);
        for (double time = 0; time < 5; time += frame) {
            int[] move = curve.frame(yaw, pitch, to, 0, frame, DEGREES_PER_PIXEL, SIZE);
            yaw += move[0] * DEGREES_PER_PIXEL;
            pitch += move[1] * DEGREES_PER_PIXEL;
            top = Math.max(top, Math.hypot(move[0], move[1]) * DEGREES_PER_PIXEL / frame);
            double left = AimCurve.wrap(to - yaw);
            if (Math.signum(left) != Math.signum(way)) past = Math.max(past, Math.abs(left));
            if (curve.still()) return new double[] {time, top, past};
        }
        throw new AssertionError("never got there");
    }

    @Test
    void arrivesInAHumanTimeWithoutSnappingOrSwingingPast() {
        for (long seed = 0; seed < 50; seed++) {
            for (double frame : new double[] {1 / 240.0, 1 / 60.0, 1 / 20.0}) {
                double[] result = turn(seed, 0, 170, frame);
                assertTrue(result[0] > 0.4 && result[0] < 2, "took " + result[0]);
                assertTrue(result[1] < 420, "speed " + result[1]);
                assertTrue(result[2] < 3, "past by " + result[2]);
            }
        }
    }

    @Test
    void goesAlongWithWhatGoesPast() {
        for (long seed = 0; seed < 50; seed++) {
            AimCurve curve = new AimCurve(new Random(seed));
            double yaw = 0;
            double target = 25;
            double furthest = 0;
            for (int i = 0; i < 90; i++) { // 1.5 seconds, 80 degrees a second
                yaw += curve.frame(yaw, 0, target, 0, 80, 0, 1 / 60.0, DEGREES_PER_PIXEL, SIZE)[0] * DEGREES_PER_PIXEL;
                target += 80 / 60.0;
                if (i > 45) furthest = Math.max(furthest, Math.abs(target - yaw));
            }
            assertTrue(furthest < 2, "off by " + furthest);
        }
    }

    @Test
    void copesWithTenFramesASecond() {
        assertTrue(turn(1, 0, 90, 0.1)[0] < 3);
    }

    @Test
    void speedVaries() {
        assertTrue(Math.abs(turn(1, 0, 170, 0.01)[1] - turn(2, 0, 170, 0.01)[1]) > 1);
    }

    @Test
    void takesTheShortWayRound() {
        assertTrue(new AimCurve(new Random(1)).frame(170, 0, -170, 0, 0.05, DEGREES_PER_PIXEL, SIZE)[0] > 0);
        assertEquals(-20, AimCurve.wrap(340), 1e-9);
    }

    private interface Target {
        /** Yaw and pitch at a time. */
        double[] at(double time);
    }

    /** What the mouse did from one time to another: {moves, changes of direction, furthest off the target}. */
    private static double[] watch(long seed, Target target, double from, double to, int fps, double degreesPerPixel, int late, double size) {
        AimCurve curve = new AimCurve(new Random(seed));
        ArrayDeque<int[]> onTheWay = new ArrayDeque<>();
        double yaw = 0;
        double pitch = 30;
        int moves = 0;
        int turns = 0;
        double off = 0;
        int[] last = {0, 0};
        for (int frame = 0; frame < to * fps; frame++) {
            double time = (double) frame / fps;
            double[] want = target.at(time);
            int[] move = curve.frame(yaw, pitch, want[0], want[1], 1.0 / fps, degreesPerPixel, size);
            onTheWay.add(move);
            if (onTheWay.size() > late) {
                int[] lands = onTheWay.remove();
                yaw += lands[0] * degreesPerPixel;
                pitch += lands[1] * degreesPerPixel;
            }
            if (time < from) continue;
            if (move[0] != 0 || move[1] != 0) moves++;
            for (int axis = 0; axis < 2; axis++) {
                if (move[axis] == 0) continue;
                if (last[axis] == -Integer.signum(move[axis])) turns++;
                last[axis] = Integer.signum(move[axis]);
            }
            off = Math.max(off, Math.hypot(AimCurve.wrap(want[0] - yaw), want[1] - pitch));
        }
        return new double[] {moves, turns, off};
    }

    @Test
    void holdsStillOnceItIsThere() {
        for (double degreesPerPixel : new double[] {0.0096, 0.06, 0.15, 0.33, 0.61}) {
            for (int fps : new int[] {60, 120, 240}) {
                for (int late = 0; late <= 2; late++) {
                    for (double size : new double[] {0.1, 1.4, 6}) {
                        for (long seed = 1; seed <= 20; seed++) {
                            Random random = new Random(seed * 7919);
                            double[] want = {20 + 140 * random.nextDouble(), -10 + 30 * random.nextDouble()};
                            double[] seen = watch(seed, time -> want, 3, 6, fps, degreesPerPixel, late, size);
                            String what = degreesPerPixel + " degrees a pixel, " + fps + " fps, " + late + " late, size " + size;
                            assertEquals(0, seen[0], "mouse moves: " + what);
                            assertTrue(seen[2] <= Math.max(size, 2.2 * degreesPerPixel), "off by " + seen[2] + ": " + what);
                        }
                    }
                }
            }
        }
    }

    @Test
    void followsAWalkingAnimalCalmly() {
        for (int fps : new int[] {60, 120, 240}) {
            for (int late = 0; late <= 2; late++) {
                for (long seed = 1; seed <= 20; seed++) {
                    // a cow five blocks away walks past and nods. The game moves it 20 times a second
                    double speed = 6 + 2 * (seed % 5);
                    double[] seen = watch(seed, time -> {
                        double tick = Math.floor(time * 20) / 20;
                        return new double[] {20 + speed * tick, 10 + 0.15 * Math.sin(tick * 7)};
                    }, 2, 7, fps, DEGREES_PER_PIXEL, late, 1.1);
                    assertTrue(seen[1] <= 5, seen[1] + " changes of direction in 5 seconds at " + fps + " fps, " + late + " late");
                    assertTrue(seen[2] < 5, "off by " + seen[2]);
                }
            }
        }
    }

    /** Degrees between where one looks and a point that is up blocks over the eyes and x, z beside them. */
    private static double apart(double yaw, double pitch, double x, double up, double z) {
        double flat = Math.cos(Math.toRadians(pitch));
        double dot = -Math.sin(Math.toRadians(yaw)) * flat * x - Math.sin(Math.toRadians(pitch)) * up + Math.cos(Math.toRadians(yaw)) * flat * z;
        return Math.toDegrees(Math.acos(Math.clamp(dot / Math.sqrt(x * x + up * up + z * z), -1, 1)));
    }

    @Test
    void doesNotSpinForAPointStraightOverhead() {
        for (double up : new double[] {3, -1.6, 5}) {
            for (double behind = 0.05; behind < 0.36; behind += 0.1) {
                for (long seed = 1; seed <= 20; seed++) {
                    AimCurve curve = new AimCurve(new Random(seed));
                    double size = Math.toDegrees(Math.atan(0.5 / Math.abs(up)));
                    double yaw = 0;
                    double pitch = 10;
                    double turned = 0;
                    for (int frame = 0; frame < 240; frame++) {
                        // it stands a little to and fro
                        double z = -behind + 0.03 * Math.sin(frame / 20.0);
                        double targetPitch = -Math.toDegrees(Math.atan2(up, Math.abs(z)));
                        int[] move = curve.frame(yaw, pitch, z < 0 ? 180 : 0, targetPitch, 1 / 60.0, DEGREES_PER_PIXEL, size);
                        yaw += move[0] * DEGREES_PER_PIXEL;
                        pitch = Math.clamp(pitch + move[1] * DEGREES_PER_PIXEL, -90, 90);
                        turned += Math.abs(move[0]) * DEGREES_PER_PIXEL;
                    }
                    String what = up + " up, " + behind + " behind";
                    assertTrue(turned < 5, "yaw turned " + turned + ": " + what);
                    assertTrue(apart(yaw, pitch, 0, up, -behind) <= size, "not on it: " + what);
                    assertTrue(curve.still(), what);
                }
            }
        }
    }

    @Test
    void turnsForWhatIsBesideThePoleWhenItMustBeExact() {
        AimCurve curve = new AimCurve(new Random(1));
        double yaw = 0;
        double pitch = 0;
        for (int frame = 0; frame < 300; frame++) {
            int[] move = curve.frame(yaw, pitch, 90, -60, 1 / 60.0, DEGREES_PER_PIXEL, 0.5);
            yaw += move[0] * DEGREES_PER_PIXEL;
            pitch += move[1] * DEGREES_PER_PIXEL;
        }
        assertTrue(apart(yaw, pitch, -0.5, Math.sqrt(3) / 2, 0) <= 0.5);
    }
}
