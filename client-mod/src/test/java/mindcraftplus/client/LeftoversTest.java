package mindcraftplus.client;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.Set;
import mindcraftplus.client.motor.Leftovers;
import org.junit.jupiter.api.Test;

class LeftoversTest {
    private static final Set<String> NONE = Set.of();
    private static final Set<String> ATTACK = Set.of("attack");
    private final Leftovers<String> left = new Leftovers<>();

    @Test
    void aReleaseLostWhileThePacksLoadIsMadeAfterwards() {
        left.add(ATTACK);
        for (int i = 0; i < 100; i++) assertEquals(NONE, left.tick(ATTACK, false), "the game would not hear it");
        assertEquals(ATTACK, left.tick(ATTACK, true));
        assertEquals(ATTACK, left.tick(ATTACK, true), "until it is up");
        for (int i = 0; i < 3; i++) assertEquals(NONE, left.tick(NONE, true));
        assertEquals(NONE, left.tick(ATTACK, true), "later it is the owner's");
    }

    @Test
    void aToggleThatComesBackWhenChatClosesIsTurnedOff() {
        left.add(Set.of("sneak"));
        for (int i = 0; i < 100; i++) assertEquals(NONE, left.tick(NONE, false), "chat is open, and it looks up");
        assertEquals(Set.of("sneak"), left.tick(Set.of("sneak"), true));
    }

    @Test
    void whatTheOwnerPressesIsLeftAlone() {
        left.add(Set.of("attack", "forward"));
        left.owned("forward");
        assertEquals(ATTACK, left.tick(Set.of("attack", "forward"), true));
    }

    @Test
    void theBotLooksAfterItsOwnKeysWhenItHasControl() {
        left.add(ATTACK);
        left.clear();
        assertEquals(NONE, left.tick(ATTACK, true));
    }
}
