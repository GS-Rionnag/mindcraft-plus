package mindcraftplus.client.reader;

import com.google.gson.JsonObject;
import java.util.ArrayDeque;

/**
 * What a person would make of a sound: its name, how far to one side it is, and roughly how far away. Front or behind,
 * the height and the place are never worked out, so they cannot leave the mod. This knows nothing of the game: where a
 * sound is comes in as the way from the eye to it, and goes no further.
 *
 * tests/unit/helpers/sim_ears.js does the same for the simulated body. src/test/resources/heard.json holds both to it.
 */
public final class Heard {
    private static final double SILENT = 0.03; // a loudness under this is not heard
    private static final double MIDDLE = Math.sin(Math.toRadians(10)); // people cannot tell less than that
    private static final double ASIDE = Math.sin(Math.toRadians(45)); // and beyond that only the side
    private static final double NEAR = 5;
    private static final double MID = 11;
    private static final double CARRIES = 24; // what is heard from further away than this may be loud and far

    private Heard() {}

    /**
     * @param x the way from the eye to the sound, in blocks
     * @param yaw the player's own heading
     * @param range how far the game lets it be heard, infinite for what has no place
     * @return {event, sound, side, away, yaw} for Node, or null when it is not heard. away is missing for what carries far
     */
    public static JsonObject message(String sound, double x, double y, double z, double yaw, double volume, double range) {
        double blocks = Math.sqrt(x * x + y * y + z * z);
        // written so that what is not a number is not heard either
        if (Double.isInfinite(range) || !(blocks < range) || !(Math.min(volume, 1) * (1 - blocks / range) >= SILENT)) return null;
        double facing = Math.toRadians(yaw);
        // the part of the way that goes to the right, as stereo gives it
        double right = blocks == 0 ? 0 : (-x * Math.cos(facing) - z * Math.sin(facing)) / blocks;
        String way = right > 0 ? "right" : "left";
        double off = Math.abs(right);
        JsonObject message = new JsonObject();
        message.addProperty("event", "heard");
        message.addProperty("sound", sound);
        message.addProperty("side", off <= MIDDLE ? "middle" : off <= ASIDE ? "bit " + way : way);
        if (range <= CARRIES) message.addProperty("away", blocks <= NEAR ? "near" : blocks <= MID ? "mid" : "far");
        message.addProperty("yaw", Math.round(yaw * 1000) / 1000.0);
        return message;
    }

    /** Keeps back what says nothing new: the same sound from the same side and as far, and one that comes too often. */
    public static final class Repeats {
        private static final long SAME_MS = 500;
        private static final long SECOND_MS = 1000;
        private static final int MOST = 10; // of one sound in a second
        private static final String HISS = "entity.creeper.primed"; // which is never too often

        private record Told(String sound, String side, String away, long at) {}

        private final ArrayDeque<Told> told = new ArrayDeque<>(); // in the last second

        /** @return whether a message is told now. It counts as told then */
        public boolean passes(JsonObject message, long now) {
            while (!told.isEmpty() && now - told.getFirst().at >= SECOND_MS) told.removeFirst();
            Told next = new Told(message.get("sound").getAsString(), message.get("side").getAsString(),
                message.has("away") ? message.get("away").getAsString() : "", now);
            int count = 0;
            for (Told before : told) {
                if (!before.sound.equals(next.sound)) continue;
                if (before.side.equals(next.side) && before.away.equals(next.away) && now - before.at < SAME_MS) return false;
                count++;
            }
            if (count >= MOST && !next.sound.equals(HISS)) return false;
            told.addLast(next);
            return true;
        }
    }
}
