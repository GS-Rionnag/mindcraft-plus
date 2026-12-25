package mindcraftplus.client.motor;

import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * What the bot held when it lost control, until the game is sure to have let go of it. The game drops the release of a mouse
 * button while it loads resource packs, and a key set to toggle comes on again by itself when chat closes. Either would go on
 * in the owner's hands. A key the owner presses is theirs, and is left alone from then on. Holds no game objects, so it can
 * be tested alone.
 */
public final class Leftovers<K> {
    /** Ticks in a row, with the game listening, that a key must be up to be done with. */
    private static final int QUIET = 3;

    private final Map<K, Integer> ticksUp = new HashMap<>();

    /** The bot lost control while it held these, or wanted to. */
    public void add(Set<K> keys) {
        keys.forEach(key -> ticksUp.put(key, 0));
    }

    /** The owner pressed this one. */
    public void owned(K key) {
        ticksUp.remove(key);
    }

    /** The bot has control again, and looks after its keys itself. */
    public void clear() {
        ticksUp.clear();
    }

    /**
     * To be asked every tick.
     * @param down the keys the game takes to be down
     * @param listening whether keys reach the game now: no screen is open and nothing is loading
     * @return the keys to let go of now
     */
    public Set<K> tick(Set<K> down, boolean listening) {
        Set<K> letGo = new HashSet<>();
        for (K key : Set.copyOf(ticksUp.keySet())) {
            if (down.contains(key)) {
                ticksUp.put(key, 0);
                if (listening) letGo.add(key);
            } else if (!listening) {
                ticksUp.put(key, 0);
            } else if (ticksUp.merge(key, 1, Integer::sum) >= QUIET) {
                ticksUp.remove(key);
            }
        }
        return letGo;
    }
}
