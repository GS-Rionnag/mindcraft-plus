package mindcraftplus.client.motor;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.Set;
import net.minecraft.world.phys.AABB;
import org.junit.jupiter.api.Test;

class SparedTest {
    private static final AABB AT = new AABB(1, 64, 0, 1.6, 65.8, 0.6);
    private static final Set<Integer> FRIEND = Set.of(7);
    private final Spared spared = new Spared();

    @Test
    void oneInViewIsWhereItIs() {
        spared.tick(FRIEND, id -> AT);
        assertEquals(List.of(AT), spared.boxes(FRIEND));
        assertEquals(List.of(), spared.boxes(Set.of()), "it is no longer one to spare");
    }

    @Test
    void oneWhoWentOutOfViewIsStillThereForAWhile() {
        spared.tick(FRIEND, id -> AT);
        for (int i = 0; i < Spared.REMEMBERED; i++) {
            spared.tick(FRIEND, id -> null);
            assertTrue(spared.boxes(FRIEND).get(0).contains(AT.getCenter().add(0.8, 0, 0)), "and has moved a little");
        }
        spared.tick(FRIEND, id -> null);
        assertEquals(List.of(), spared.boxes(FRIEND));
    }
}
