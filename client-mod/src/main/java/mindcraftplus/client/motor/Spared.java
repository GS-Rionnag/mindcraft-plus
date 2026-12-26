package mindcraftplus.client.motor;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.IntFunction;
import net.minecraft.world.phys.AABB;

/**
 * Where those that must not be hit were seen last. One who fights beside the player is within the sweep of the sword and out of view, so
 * being out of view does not mean being gone.
 */
final class Spared {
    static final int REMEMBERED = 60; // ticks
    private static final double MOVED = 0.6; // blocks around the last place, for one that is out of view

    private record Last(AABB box, int tick) {}

    private final Map<Integer, Last> last = new HashMap<>();
    private int tick;

    /** To be called every tick. @param see gives the space one takes up, or null when it is not seen now */
    void tick(Set<Integer> ids, IntFunction<AABB> see) {
        tick++;
        for (int id : ids) {
            AABB box = see.apply(id);
            if (box != null) last.put(id, new Last(box, tick));
        }
        last.values().removeIf(at -> tick - at.tick > REMEMBERED);
    }

    /** The space that must not be hit, for those of these that are there or were a moment ago. */
    List<AABB> boxes(Set<Integer> ids) {
        List<AABB> boxes = new ArrayList<>();
        for (int id : ids) {
            Last at = last.get(id);
            if (at != null) boxes.add(at.tick == tick ? at.box : at.box.inflate(MOVED, 0, MOVED));
        }
        return boxes;
    }

    void forget() {
        last.clear();
    }
}
