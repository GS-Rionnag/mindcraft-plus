package mindcraftplus.client;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Random;
import mindcraftplus.client.screen.CursorPath;
import org.junit.jupiter.api.Test;

class CursorPathTest {
    @Test
    void goesFromWhereItIsToTheSlotWithoutJumps() {
        for (int seed = 0; seed < 200; seed++) {
            Random random = new Random(seed);
            double toX = random.nextDouble() * 1900;
            double toY = random.nextDouble() * 1000;
            CursorPath path = new CursorPath(300, 200, Math.hypot(toX - 300, toY - 200) / 3, random);
            double way = Math.hypot(toX - 300, toY - 200);
            double[] last = path.at(0, toX, toY);
            assertEquals(300, last[0], 1e-9);
            assertEquals(200, last[1], 1e-9);
            double frame = 1 / 60.0;
            for (double t = frame; t < path.seconds() + frame; t += frame) {
                double[] now = path.at(t, toX, toY);
                assertTrue(Math.hypot(now[0] - last[0], now[1] - last[1]) <= way * 2.1 * frame / path.seconds() + 1, "a jump, seed " + seed);
                last = now;
            }
            assertEquals(toX, last[0], 1e-6);
            assertEquals(toY, last[1], 1e-6);
        }
    }

    @Test
    void takesLongerOverALongWayAndIsQuick() {
        double near = 0;
        double far = 0;
        for (int seed = 0; seed < 100; seed++) {
            near += new CursorPath(0, 0, 18, new Random(seed)).seconds() / 100;
            far += new CursorPath(0, 0, 300, new Random(seed)).seconds() / 100;
        }
        assertTrue(near > 0.08 && near < 0.2, "near: " + near);
        assertTrue(far > near * 1.5 && far < 0.45, "far: " + far);
    }

    @Test
    void followsASlotThatMoves() {
        CursorPath path = new CursorPath(0, 0, 100, new Random(1));
        path.at(path.seconds() / 2, 100, 100);
        double[] end = path.at(path.seconds(), 400, 50);
        assertEquals(400, end[0], 1e-6);
        assertEquals(50, end[1], 1e-6);
    }
}
