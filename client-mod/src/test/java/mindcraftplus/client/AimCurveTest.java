package mindcraftplus.client;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Random;
import mindcraftplus.client.motor.AimCurve;
import org.junit.jupiter.api.Test;

class AimCurveTest {
    private static final double DEGREES_PER_PIXEL = 0.15;

    /** Turns to the target and returns {seconds taken, top speed, furthest past the target}. */
    private static double[] turn(long seed, double from, double to, double frame) {
        AimCurve curve = new AimCurve(new Random(seed));
        double yaw = from;
        double pitch = 30;
        double top = 0;
        double past = 0;
        double way = AimCurve.wrap(to - from);
        for (double time = 0; time < 5; time += frame) {
            int[] move = curve.frame(yaw, pitch, to, 0, frame, DEGREES_PER_PIXEL);
            yaw += move[0] * DEGREES_PER_PIXEL;
            pitch += move[1] * DEGREES_PER_PIXEL;
            top = Math.max(top, Math.hypot(move[0], move[1]) * DEGREES_PER_PIXEL / frame);
            double left = AimCurve.wrap(to - yaw);
            if (Math.signum(left) != Math.signum(way)) past = Math.max(past, Math.abs(left));
            if (Math.hypot(left, pitch) < AimCurve.AIMED) return new double[] {time, top, past};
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
    void copesWithTenFramesASecond() {
        assertTrue(turn(1, 0, 90, 0.1)[0] < 3);
    }

    @Test
    void speedVaries() {
        assertTrue(Math.abs(turn(1, 0, 170, 0.01)[1] - turn(2, 0, 170, 0.01)[1]) > 1);
    }

    @Test
    void takesTheShortWayRound() {
        assertTrue(new AimCurve(new Random(1)).frame(170, 0, -170, 0, 0.05, DEGREES_PER_PIXEL)[0] > 0);
        assertEquals(-20, AimCurve.wrap(340), 1e-9);
    }
}
