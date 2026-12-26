package mindcraftplus.dev;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.locks.LockSupport;
import net.fabricmc.fabric.api.client.keymapping.v1.KeyMappingHelper;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.world.phys.Vec3;

/**
 * Plays a recording of trainer-mod once more, for a film: trainer-mod/study/playback.js makes the file. The game does each tick by itself, with
 * the keys that were held and the view that there was, so the hand, the bobbing and the width of the picture are its own. After each tick the
 * player is put where the recording has them, so nothing adds up. How far off the game's own step was is told at the end: it shows
 * whether this is the same land.
 *
 * Time does not run here, it is counted: every third frame begins a tick, and the two after it are a third and two thirds of a tick later.
 * So each picture of the film is of an exact moment, however long it took to draw.
 */
public final class Playback {
    private static final int FRAMES = 3; // for a tick
    private static final int HEAD = 9;
    private static final int NUMBERS = HEAD + 2 + 2 * FRAMES; // for a tick: x, y, z, speed of x, y, z, keys, clicks, sprinting, and yaw and pitch in it and in each frame

    private static double[] all;
    private static int tick = -1; // the one under way
    private static int frame; // of it
    private static long next; // when the next frame may begin
    private static long each; // nanoseconds
    private static JsonArray off;
    private static int first_row;

    private Playback() { }

    static void start(JsonObject request, JsonObject answer) {
        JsonArray read;
        try {
            read = JsonParser.parseString(Files.readString(Path.of(request.get("file").getAsString()))).getAsJsonArray();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        double[] numbers = new double[read.size()];
        for (int i = 0; i < numbers.length; i++) numbers[i] = read.get(i).getAsDouble();
        each = 1_000_000_000L / request.get("fps").getAsInt();
        off = new JsonArray();
        tick = -1;
        frame = FRAMES - 1;
        next = System.nanoTime();
        first_row = Tape.last() + 1;
        all = numbers;
        answer.addProperty("row", first_row);
    }

    static void tell(JsonObject answer) {
        answer.addProperty("tick", tick);
        answer.addProperty("over", all == null);
        if (all != null) return;
        answer.addProperty("row", first_row);
        answer.add("off", off);
    }

    public static boolean on() {
        return all != null;
    }

    private static double of(int number) {
        return all[tick * NUMBERS + number];
    }

    /** A frame begins. @return whether a tick does as well */
    public static boolean step() {
        while (System.nanoTime() < next) LockSupport.parkNanos(next - System.nanoTime());
        while (Film.behind()) LockSupport.parkNanos(1_000_000);
        next = Math.max(next + each, System.nanoTime() - each);
        frame = (frame + 1) % FRAMES;
        if (frame > 0) return false;
        if ((tick + 1) * NUMBERS >= all.length) {
            all = null;
            KeyMapping.releaseAll();
            return false;
        }
        tick++;
        return true;
    }

    /** How much of a tick has gone by. */
    public static float part() {
        return (float) frame / FRAMES;
    }

    private static KeyMapping[] keys(Minecraft minecraft) {
        var options = minecraft.options;
        return new KeyMapping[] {options.keyUp, options.keyDown, options.keyLeft, options.keyRight, options.keyJump, options.keyShift, options.keySprint, options.keyAttack, options.keyUse};
    }

    /** Before the tick: the hands as they were. */
    static void before(Minecraft minecraft) {
        if (all == null || tick < 0 || minecraft.player == null) return;
        view(minecraft.player, tick * NUMBERS + HEAD);
        KeyMapping[] keys = keys(minecraft);
        int held = (int) of(6), clicked = (int) of(7);
        for (int i = 0; i < keys.length; i++) {
            keys[i].setDown((held >> i & 1) == 1);
            if ((clicked >> i & 1) == 1) KeyMapping.click(KeyMappingHelper.getBoundKeyOf(keys[i]));
        }
    }

    /** After it: the player to where they were. */
    static void after(Minecraft minecraft) {
        LocalPlayer player = minecraft.player;
        if (all == null || tick < 0 || player == null) return;
        Vec3 at = new Vec3(of(0), of(1), of(2));
        off.add(Math.round(player.position().distanceTo(at) * 10000) / 10000.0);
        player.setPos(at);
        player.setDeltaMovement(of(3), of(4), of(5));
        player.setSprinting(of(8) == 1);
    }

    /** Where the mouse would turn the player. */
    public static void turn(LocalPlayer player) {
        if (all != null && tick >= 0 && player != null) view(player, tick * NUMBERS + HEAD + 2 + 2 * frame);
    }

    private static void view(LocalPlayer player, int at) {
        player.setYRot((float) all[at]);
        player.setXRot((float) all[at + 1]);
    }
}
