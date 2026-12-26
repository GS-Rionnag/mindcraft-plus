package mindcraftplus.client;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import mindcraftplus.client.motor.Flight;
import org.junit.jupiter.api.Test;

class FlightTest {
    @Test
    void hitsWhatItAimsAt() {
        for (double flat : new double[] {2, 8, 20, 45}) {
            for (double height : new double[] {-6, -1, 0, 1, 5}) {
                Flight.Shot shot = Flight.aim(3, flat, height);
                double[] there = Flight.at(3, shot.pitch(), flat);
                assertEquals(height, there[0], 0.01, flat + " away, " + height + " up");
                assertEquals(there[1], shot.ticks(), 1e-9);
            }
        }
    }

    @Test
    void aimsHigherTheFurtherItIs() {
        assertTrue(Flight.aim(3, 40, 0).pitch() < Flight.aim(3, 10, 0).pitch());
        assertTrue(Flight.aim(3, 10, 0).pitch() < 0);
    }

    @Test
    void saysWhenItIsOutOfRange() {
        assertNull(Flight.aim(1, 60, 0));
    }
}
