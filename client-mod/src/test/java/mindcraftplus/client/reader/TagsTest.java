package mindcraftplus.client.reader;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.HashSet;
import java.util.Set;
import org.junit.jupiter.api.Test;

class TagsTest {
    @Test
    void aDistanceIsToldInStepsOfATenth() {
        Set<Double> told = new HashSet<>();
        for (double away = 1; away < 64; away += 0.01) {
            double judged = Tags.judged(away);
            assertTrue(Math.abs(judged / away - 1) < 0.05, away + " is told as " + judged); // Node counts on this
            told.add(judged);
        }
        assertEquals(45, told.size(), 1);
    }
}
