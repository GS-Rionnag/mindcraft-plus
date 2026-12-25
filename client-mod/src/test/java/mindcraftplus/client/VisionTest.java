package mindcraftplus.client;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import mindcraftplus.client.control.Vision;
import org.junit.jupiter.api.Test;

class VisionTest {
    private static final int ENTER = 257;
    private static final int KEYPAD_ENTER = 335;
    private final Vision vision = new Vision();

    @Test
    void beginsInSightAndTheOwnersEnterInChatSwitchesIt() {
        assertFalse(vision.seesAll());
        for (int key : new int[] {ENTER, KEYPAD_ENTER}) {
            vision.key(key, true);
            assertEquals(Vision.Answer.SWITCHED, vision.seeAll(5));
            assertTrue(vision.seesAll());
            assertEquals(Vision.Answer.ALREADY, vision.seeAll(6));
            assertTrue(vision.sight(7));
            assertFalse(vision.sight(8));
        }
    }

    @Test
    void nothingElseDoes() {
        assertEquals(Vision.Answer.NOT_TYPED, vision.seeAll(1));
        vision.key(ENTER, false); // on a button of a dialog the server made
        assertEquals(Vision.Answer.NOT_TYPED, vision.seeAll(1));
        vision.key('S', true);
        assertEquals(Vision.Answer.NOT_TYPED, vision.seeAll(1));
        vision.key(ENTER, true);
        vision.somethingElse(); // a click, a key of the bot, or the next tick
        assertEquals(Vision.Answer.NOT_TYPED, vision.seeAll(1));
        assertFalse(vision.seesAll());
    }

    @Test
    void textThatAClickWroteIsNotTyped() {
        vision.textClicked();
        vision.key(ENTER, true);
        assertEquals(Vision.Answer.NOT_TYPED, vision.seeAll(1));
        vision.key('L', true); // also with something typed after it
        vision.key(ENTER, true);
        assertEquals(Vision.Answer.NOT_TYPED, vision.seeAll(1));
        vision.textCleared();
        assertEquals(Vision.Answer.NOT_TYPED, vision.seeAll(1));
        vision.key(ENTER, true);
        assertEquals(Vision.Answer.SWITCHED, vision.seeAll(1));
    }

    @Test
    void eachSwitchHasANumberOfItsOwn() {
        assertEquals(0, vision.id());
        vision.key(ENTER, true);
        vision.seeAll(100);
        assertEquals(100, vision.id());
        vision.sight(100); // within the same millisecond
        assertEquals(101, vision.id());
    }
}
