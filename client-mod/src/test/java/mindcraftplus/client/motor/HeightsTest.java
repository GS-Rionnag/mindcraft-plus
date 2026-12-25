package mindcraftplus.client.motor;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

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
}
