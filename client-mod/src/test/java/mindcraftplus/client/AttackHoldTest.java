package mindcraftplus.client;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import mindcraftplus.client.motor.AttackHold;
import org.junit.jupiter.api.Test;

class AttackHoldTest {
    private final AttackHold<String> hold = new AttackHold<>();
    private boolean down;

    /** One tick with the crosshair on a block. The ones that are to go have names that begin with "ore". */
    private boolean tick(String target, double speed, boolean gone) {
        down = hold.allows(down, target, target != null && target.startsWith("ore"), speed, gone, false, false);
        return down;
    }

    /** Breaks a block in 10 ticks and one to begin with. */
    private void breaks(String block) {
        for (int i = 0; i < 11; i++) assertTrue(tick(block, 0.1, false));
    }

    @Test
    void itStaysDownOverStoneWhileTheViewGoesToTheNextBlock() {
        breaks("ore 1");
        assertTrue(tick("stone 1", 0.1, true), "the game waits");
        for (int i = 0; i < 4; i++) assertTrue(tick("stone 1", 0.1, false));
        for (int i = 0; i < 5; i++) assertTrue(tick("stone 1", 0.1, false), "less than half of it");
        assertTrue(tick("ore 2", 0.1, false));
    }

    @Test
    void itComesUpBeforeABlockThatIsToStayBreaks() {
        breaks("ore 1");
        tick("stone 1", 0.1, true);
        int ticks = 1;
        while (tick("stone 1", 0.1, false)) ticks++;
        assertEquals(5 + 5, ticks, "5 in which the game waits, and one and 4 tenths of it");
        assertFalse(tick("stone 2", 0.1, false), "nor does it go down on another");
        assertFalse(tick(null, 0, false));
        assertTrue(tick("ore 2", 0.1, false));
    }

    @Test
    void aBlockKeepsItsCrackWhileTheCrosshairIsOnAir() {
        assertTrue(tick("ore 1", 0.1, false));
        for (int i = 0; i < 4; i++) assertTrue(tick("stone 1", 0.1, false));
        assertTrue(tick(null, 0, false));
        assertTrue(tick("stone 1", 0.1, false));
        assertFalse(tick("stone 1", 0.1, false), "that would be half of it");
    }

    @Test
    void aBlockKeepsItsCrackWhileAnotherBreaksAtOnce() {
        assertTrue(tick("ore grass 1", 1, false));
        assertTrue(tick("stone 1", 0.4, false));
        assertTrue(tick("stone 1", 0.4, false));
        assertTrue(tick("ore grass 2", 1, false));
        assertFalse(tick("stone 1", 0.4, false), "the game goes on at 0.4");
    }

    @Test
    void whatBreaksAtOnceIsNeverHit() {
        breaks("ore 1");
        assertTrue(tick("stone 1", 0.1, true));
        for (int i = 0; i < 4; i++) assertTrue(tick("torch", 1, false), "the game waits still");
        assertFalse(tick("torch", 1, false));
        assertTrue(tick("ore 2", 0.1, false));
        assertFalse(tick("torch", 1, false));
        assertTrue(tick("ore 2", 0.1, false));
        assertFalse(tick("glass", 0.6, false), "nor what takes two ticks");
    }

    @Test
    void theGameDoesNotWaitAfterWhatBrokeAtOnceOrWasTakenByAnother() {
        assertTrue(tick("ore grass", 1, false));
        assertFalse(tick("torch", 1, true));
        assertTrue(tick("ore 1", 0.1, false));
        assertTrue(tick("ore 1", 0.1, false));
        assertFalse(tick("torch", 1, true), "it was not nearly broken");
    }

    @Test
    void thePauseLastsUntilThereIsABlockUnderTheCrosshair() {
        breaks("ore 1");
        assertTrue(tick(null, 0, true));
        for (int i = 0; i < 9; i++) assertTrue(tick(null, 0, false));
        for (int i = 0; i < 5; i++) assertTrue(tick("torch", 1, false));
        assertFalse(tick("torch", 1, false));
    }

    @Test
    void itDoesNotGoDownOnACreature() {
        assertFalse(hold.allows(false, "ore 1", true, 0.1, false, false, true));
        assertTrue(hold.allows(true, "ore 1", true, 0.1, false, false, true), "holding does not hit one");
    }

    @Test
    void inCreativeModeEveryBlockBreaksAtOnce() {
        assertTrue(hold.allows(false, "ore 1", true, 1, false, true, false));
        assertTrue(hold.allows(true, "stone 1", false, 1, true, true, false), "the game waits then, too");
        for (int i = 0; i < 4; i++) assertTrue(hold.allows(true, "stone 1", false, 1, false, true, false));
        assertFalse(hold.allows(true, "stone 1", false, 1, false, true, false));
    }
}
