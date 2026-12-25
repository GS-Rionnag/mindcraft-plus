package mindcraftplus.client;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import mindcraftplus.client.reader.Heard;
import org.junit.jupiter.api.Test;

class HeardTest {
    private static final String COW = "entity.cow.ambient";
    private static final Set<String> SIDES = Set.of("left", "bit left", "middle", "bit right", "right");
    private static final Set<String> AWAY = Set.of("near", "mid", "far");

    /** The same cases hold for the simulated body, in tests/unit/ears.test.js. */
    @Test
    void hearsAsInTheListOfCases() {
        JsonArray cases = JsonParser.parseReader(new InputStreamReader(
            HeardTest.class.getResourceAsStream("/heard.json"), StandardCharsets.UTF_8)).getAsJsonArray();
        assertTrue(cases.size() > 30);
        for (JsonElement element : cases) {
            JsonObject one = element.getAsJsonObject();
            String what = one.get("what").getAsString();
            JsonArray at = one.getAsJsonArray("at");
            JsonObject message = Heard.message(COW, at.get(0).getAsDouble(), at.get(1).getAsDouble(), at.get(2).getAsDouble(),
                one.get("yaw").getAsDouble(), one.get("volume").getAsDouble(), one.get("range").getAsDouble());
            if (one.get("gives").isJsonNull()) {
                assertNull(message, what);
                continue;
            }
            JsonObject gives = one.getAsJsonObject("gives");
            assertEquals(gives.get("side"), message.get("side"), what);
            assertEquals(gives.get("away"), message.get("away"), what);
        }
    }

    /** The place of a sound exists in the mod, and nothing finer than these classes may leave it. */
    @Test
    void tellsNothingOfThePlace() {
        java.util.Random random = new java.util.Random(1);
        for (int i = 0; i < 20000; i++) {
            double yaw = random.nextDouble() * 720 - 360;
            double range = i % 5 == 0 ? 32 : 16;
            JsonObject message = Heard.message(COW, random.nextGaussian() * 8, random.nextGaussian() * 4, random.nextGaussian() * 8, yaw, 1, range);
            if (message == null) continue;
            assertEquals(range > 24 ? Set.of("event", "sound", "side", "yaw") : Set.of("event", "sound", "side", "away", "yaw"), message.keySet());
            assertEquals("heard", message.get("event").getAsString());
            assertEquals(COW, message.get("sound").getAsString());
            assertTrue(SIDES.contains(message.get("side").getAsString()));
            if (message.has("away")) assertTrue(AWAY.contains(message.get("away").getAsString()));
            assertEquals(yaw, message.get("yaw").getAsDouble(), 0.001);
        }
    }

    @Test
    void doesNotHearWhatHasNoPlace() {
        assertNull(Heard.message(COW, 1, 0, 0, 0, 1, Double.POSITIVE_INFINITY));
        assertNull(Heard.message(COW, Double.NaN, 0, 0, 0, 1, 16));
    }

    private static JsonObject heard(String sound, double x, double z) {
        return Heard.message(sound, x, 0, z, 0, 1, 16);
    }

    @Test
    void tellsTheSameOnlyOnceInHalfASecond() {
        Heard.Repeats repeats = new Heard.Repeats();
        assertTrue(repeats.passes(heard(COW, 8, 0), 0));
        assertFalse(repeats.passes(heard(COW, 9, 0), 100));
        assertTrue(repeats.passes(heard(COW, 3, 0), 110), "a nearer one");
        assertTrue(repeats.passes(heard(COW, -8, 0), 120), "one on the other side");
        assertTrue(repeats.passes(heard("entity.pig.ambient", 8, 0), 130), "another sound");
        assertTrue(repeats.passes(heard(COW, 8, 0), 500));
    }

    @Test
    void tellsOneSoundTenTimesASecondAtMostButEachHiss() {
        double[][] places = {{3, 0}, {8, 0}, {13, 0}, {-3, 0}, {-8, 0}, {-13, 0}, {0, 3}, {0, 8}, {0, 13}, {2, 3}, {5, 7}, {7, 10}};
        for (String sound : new String[] {COW, "entity.creeper.primed"}) {
            Heard.Repeats repeats = new Heard.Repeats();
            int told = 0;
            for (double[] at : places) if (repeats.passes(heard(sound, at[0], at[1]), 0)) told++;
            assertEquals(sound.equals(COW) ? 10 : 12, told);
            assertTrue(repeats.passes(heard(sound, 3, 0), 1000));
        }
    }
}
