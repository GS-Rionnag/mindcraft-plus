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
