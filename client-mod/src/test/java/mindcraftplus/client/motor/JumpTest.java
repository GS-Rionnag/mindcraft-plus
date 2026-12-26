package mindcraftplus.client.motor;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class JumpTest {
    /** The heights of a jump as the game told them. */
    private static final double[] JUMP = {0, 0.42, 0.753, 1.001, 1.166, 1.249, 1.252, 1.177, 1.024, 0.796, 0.495, 0.122, 0};

    /** The heights at which a blow with one to spare beside is let through. */
    private static List<Double> free(double floor, double... heights) {
        Jump jump = new Jump();
        List<Double> free = new ArrayList<>();
        for (double up : heights) {
            jump.tick(64 + up, up == 0, up == 0);
            if (up != 0 && (jump.falls() || jump.stopped()) && !jump.lands(64 + floor)) free.add(up);
        }
        return free;
    }

    @Test
    void aBlowFallsOnTheWayDownButNotInTheLastTick() {
        assertEquals(List.of(1.177, 1.024, 0.796, 0.495), free(0, JUMP));
    }

    @Test
    void underACeilingItFallsFromWhereTheHeadMeetsIt() {
        assertEquals(List.of(1.2, 1.122, 0.967, 0.736), free(0, 0, 0.42, 0.753, 1.001, 1.166, 1.2, 1.122, 0.967, 0.736, 0.432, 0.055, 0), "three blocks high");
        assertEquals(List.of(0.2), free(0, 0, 0.2, 0.122, 0), "two blocks high");
    }

    @Test
    void ontoABlockItLandsSooner() {
        assertEquals(List.of(1.177, 1.024), free(0.5, JUMP));
    }

    @Test
    void aFallFromHigherUpLandsWhereItStoodBefore() {
        Jump jump = new Jump();
        jump.tick(64, true, false);
        jump.tick(64.6, false, false);
        assertFalse(jump.falls());
        jump.tick(64.1, false, false);
        assertTrue(jump.lands(64));
        assertEquals(64, jump.ground());
    }

    @Test
    void onlyAJumpWithTheKeyIsItsOwn() {
        Jump jump = new Jump();
        jump.tick(64, true, false);
        jump.tick(64.36, false, false);
        assertFalse(jump.own(), "thrown up by a blow");
        jump.tick(64, true, true);
        jump.tick(64.42, false, true);
        assertTrue(jump.own());
        jump.tick(64.753, false, false);
        assertTrue(jump.own());
        jump.tick(64, true, false);
        assertFalse(jump.own());
    }
}
