package mindcraftplus.client.motor;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import mindcraftplus.client.motor.BowInHand.Do;
import org.junit.jupiter.api.Test;

class BowInHandTest {
    private final BowInHand bow = new BowInHand();

    private void draw() {
        for (int i = 0; i < 10; i++) assertEquals(Do.NOTHING, bow.tick(true, false, true, false, 1));
    }

    @Test
    void theArrowIsPutBackWhenNodeLetsGo() {
        draw();
        assertEquals(Do.PUT_AWAY, bow.tick(true, false, false, false, 1));
        assertEquals(Do.NOTHING, bow.tick(false, false, false, false, 2), "and the bow is not taken again");
    }

    @Test
    void aSlotNodeAskedForIsNotChanged() {
        draw();
        assertEquals(Do.NOTHING, bow.tick(true, false, false, true, 1));
    }

    @Test
    void anArrowLetGoOnPurposeFlies() {
        draw();
        assertEquals(Do.NOTHING, bow.tick(true, false, true, false, 1));
        assertEquals(Do.NOTHING, bow.tick(false, false, false, false, 1));
    }

    @Test
    void whileChatIsOpenTheBowIsAwayAndThenItGoesOn() {
        draw();
        assertEquals(Do.PUT_AWAY, bow.tick(true, true, false, false, 1), "before the game sees the button up");
        assertTrue(bow.isAway());
        assertEquals(Do.TAKE_BACK, bow.tick(false, true, false, false, 2));
        assertEquals(1, bow.takeBack());
        assertFalse(bow.isAway());
        assertEquals(Do.NOTHING, bow.tick(false, false, true, false, 1));
    }

    @Test
    void escapeUndoesTheChangeOfTheSlotSoItIsMadeAgain() {
        draw();
        assertTrue(bow.stop(true));
        for (int i = 0; i < 50; i++) assertFalse(bow.idle(true, true), "the game hears no key");
        assertTrue(bow.idle(true, false));
        assertFalse(bow.idle(true, false), "later it is the owner who draws it");
    }

    @Test
    void afterAnyOtherKeyTheOwnersSlotIsLeftAlone() {
        draw();
        assertTrue(bow.stop(true));
        assertFalse(bow.idle(true, false));
        assertFalse(bow.idle(true, true));
        assertFalse(bow.idle(true, false));
    }

    @Test
    void theOwnersBowIsTheirs() {
        assertFalse(bow.stop(true));
        assertFalse(bow.idle(true, false));
    }
}
