package mindcraftplus.dev;

import com.google.gson.JsonArray;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import java.io.BufferedWriter;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import net.minecraft.client.Minecraft;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.EntityHitResult;
import net.minecraft.world.phys.HitResult;
import net.minecraft.world.phys.Vec3;

/**
 * Writes a run down while it is played, a line for each tick of the client in ticks.jsonl and one for each frame in mouse.jsonl, so that a
 * game that goes down loses a second and not the run. tests/client/recording says what a row holds. It is only for looking at afterwards:
 * what is in it may be hidden from the bot, and never goes to it.
 */
final class Tape {
    private static final double NEAR = 16; // blocks, in which creatures are written down
    private static final double ON_SCREEN = 50; // degrees from the crosshair, about to the corner of the picture
    private static final int FLUSH = 20; // ticks
    private static final String[] FIELDS = {"ms", "x", "y", "z", "keys", "health", "drop", "ground", "items", "tick", "state", "free", "friction", "slowness", "food", "charge", "foe"};

    private static BufferedWriter rows;
    private static BufferedWriter mouse;
    private static int n;

    private Tape() { }

    static void start(Path folder) {
        stop();
        try {
            Files.createDirectories(folder);
            rows = Files.newBufferedWriter(folder.resolve("ticks.jsonl"));
            mouse = Files.newBufferedWriter(folder.resolve("mouse.jsonl"));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        n = 0;
    }

    /** @return the number of the row written last, or -1. To be asked on the thread of the game */
    static int last() {
        return rows == null ? -1 : n - 1;
    }

    /** @return how many rows were written */
    static int stop() {
        if (rows == null) return 0;
        try {
            rows.close();
            mouse.close();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        rows = null;
        mouse = null;
        return n;
    }

    /**
     * @param head yaw, pitch and flags of the last tick in which the player lived
     * @param body the numbers of that tick, see DevDriver
     * @param lives whether that is this tick. While the player is dead the last ones are written again, marked as a break
     */
    static void tick(Minecraft minecraft, JsonArray head, JsonArray body, boolean lives) {
        LocalPlayer player = minecraft.player;
        if (rows == null || player == null || body == null) return;
        JsonObject row = new JsonObject();
        row.addProperty("n", n);
        row.addProperty("wall", System.currentTimeMillis());
        row.addProperty("slot", player.getInventory().getSelectedSlot());
        row.add("screen", minecraft.screen == null ? JsonNull.INSTANCE : new JsonPrimitive(minecraft.screen.getClass().getSimpleName()));
        row.add("target", target(minecraft.hitResult, player));
        row.add("near", near(player));
        row.add("yaw", head.get(0));
        row.add("pitch", head.get(1));
        row.add("flags", lives ? head.get(2) : new JsonPrimitive(DevDriver.BREAK));
        JsonArray at = new JsonArray();
        for (int i = 1; i <= 3; i++) at.add(body.get(i));
        row.add("at", at);
        for (int i = 0; i < FIELDS.length; i++) if (i < 1 || i > 3) row.add(FIELDS[i], body.get(i));
        row.addProperty("ground", body.get(7).getAsInt() == 1);
        if (!lives) row.addProperty("health", 0);
        write(rows, row.toString());
        n++;
        Film.row();
        if (n % FLUSH == 0) flush();
    }

    static void frame(LocalPlayer player) {
        if (mouse == null) return;
        write(mouse, "[" + Math.max(0, n - 1) + "," + System.currentTimeMillis() + "," + Happenings.round(player.getYRot(), 1000) + "," + Happenings.round(player.getXRot(), 1000) + "]");
    }

    private static void write(BufferedWriter file, String line) {
        try {
            file.write(line);
            file.write('\n');
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static void flush() {
        try {
            rows.flush();
            mouse.flush();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** What the crosshair is on, or null: a block, or a creature and where on its body. */
    private static com.google.gson.JsonElement target(HitResult hit, LocalPlayer player) {
        JsonObject target = new JsonObject();
        if (hit instanceof BlockHitResult block && hit.getType() == HitResult.Type.BLOCK) {
            target.addProperty("block", BuiltInRegistries.BLOCK.getKey(player.level().getBlockState(block.getBlockPos()).getBlock()).getPath());
            JsonArray at = new JsonArray();
            for (int value : new int[] {block.getBlockPos().getX(), block.getBlockPos().getY(), block.getBlockPos().getZ()}) at.add(value);
            target.add("at", at);
            target.addProperty("side", block.getDirection().getName());
            return target;
        }
        if (!(hit instanceof EntityHitResult on)) return JsonNull.INSTANCE;
        Entity entity = on.getEntity();
        target.addProperty("id", entity.getId());
        target.addProperty("kind", kind(entity));
        target.addProperty("distance", Happenings.round(player.getEyePosition().distanceTo(on.getLocation()), 100));
        var box = entity.getBoundingBox();
        double yaw = Math.toRadians(player.getYRot());
        Vec3 right = new Vec3(-Math.cos(yaw), 0, -Math.sin(yaw));
        JsonObject spot = new JsonObject();
        spot.addProperty("height", Happenings.round((on.getLocation().y - box.minY) / box.getYsize(), 100));
        spot.addProperty("sideways", Happenings.round(Math.clamp(on.getLocation().subtract(box.getCenter()).dot(right) / (box.getXsize() / 2), -1, 1), 100));
        target.add("spot", spot);
        return target;
    }

    private static JsonArray near(LocalPlayer player) {
        JsonArray near = new JsonArray();
        Vec3 eye = player.getEyePosition(), look = player.getViewVector(1);
        for (Entity entity : player.level().getEntities(player, player.getBoundingBox().inflate(NEAR), entity -> entity.isAlive() && entity instanceof net.minecraft.world.entity.LivingEntity)) {
            Vec3 to = entity.getBoundingBox().getCenter().subtract(eye);
            double degrees = Math.toDegrees(Math.acos(Math.clamp(to.normalize().dot(look), -1, 1)));
            if (to.length() > NEAR || degrees > ON_SCREEN || !player.hasLineOfSight(entity)) continue;
            JsonObject one = new JsonObject();
            one.addProperty("id", entity.getId());
            one.addProperty("kind", kind(entity));
            one.addProperty("distance", Happenings.round(to.length(), 10));
            one.addProperty("degrees", Math.round(degrees));
            near.add(one);
        }
        return near;
    }

    private static String kind(Entity entity) {
        return BuiltInRegistries.ENTITY_TYPE.getKey(entity.getType()).getPath();
    }
}
