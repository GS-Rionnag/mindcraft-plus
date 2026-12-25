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

    @Test
    void onlyTheLastTickOfAJumpLands() {
        Jump jump = new Jump();
        List<Double> falling = new ArrayList<>(), landing = new ArrayList<>();
        for (double up : JUMP) {
            jump.tick(64 + up, up == 0);
            if (up != 0 && jump.falls()) falling.add(up);
            if (up != 0 && jump.lands()) landing.add(up);
        }
        assertEquals(List.of(1.177, 1.024, 0.796, 0.495, 0.122), falling);
        assertEquals(List.of(0.122), landing);
        assertEquals(64, jump.ground());
    }

    /** Whether it was ever let through on the way down. */
    private static boolean fallsFree(double... heights) {
        Jump jump = new Jump();
        boolean free = false;
        for (double up : heights) {
            jump.tick(64 + up, up == 0);
            free |= up != 0 && jump.full() && jump.falls() && !jump.lands();
        }
        return free;
    }

    @Test
    void underACeilingNoBlowFallsInTheAir() {
        assertTrue(fallsFree(JUMP));
        assertFalse(fallsFree(0, 0.42, 0.753, 1.001, 1.166, 1.2, 1.122, 0.967, 0.736, 0.432, 0.055, 0), "three blocks high");
        assertFalse(fallsFree(0, 0.2, 0.122, 0), "two blocks high");
    }

    @Test
    void aFallFromHigherUpLandsWhereItStoodBefore() {
        Jump jump = new Jump();
        jump.tick(64, true);
        jump.tick(64.6, false);
        assertFalse(jump.falls());
        jump.tick(64.1, false);
        assertTrue(jump.lands());
    }
}
