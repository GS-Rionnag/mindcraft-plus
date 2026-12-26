package mindcraftplus.client.reader;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.Arrays;
import java.util.IdentityHashMap;
import java.util.Map;
import mindcraftplus.client.control.Vision;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.core.BlockPos;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.storage.LevelResource;
import net.minecraft.world.phys.Vec3;

/**
 * Looks along with the player and tells Node what comes into view, so that it can remember. Each tick it goes on over the
 * blocks around, nearest first, and over rays further out, for a set time and no longer. A block is sent when it is
 * seen and was not sent before, is another than was sent, or was sent long ago. What is not seen is never sent, also not
 * that a block sent before has changed: that shows when it is seen again. With see-all the blocks around are sent without looking.
 */
public final class Seen {
    private static final long NANOS_PER_TICK = 2_000_000;
    private static final int NEAR = 9; // blocks around that are gone over again and again
    private static final int FAR = 28;
    private static final int UP = 10;
    private static final int DOWN = 14;
    private static final double RAY = 64;
    private static final int RAYS_PER_TICK = 60;
    private static final int MOST_PER_TICK = 2500;
    private static final int FRESH = 160; // ticks until a block that is still in view is sent again
    private static final int ENTITIES_EVERY = 4;
    private static final int FRESH_ALL = 1200; // with see-all, where what did not change is still the same
    private static final int ENTITIES_ALL = 64;

    // what was sent, by a hash of the position. Two that fall on one place only make it send more
    private static final int SIZE = 1 << 18;
    private final long[] sentAt = new long[SIZE];
    private final int[] sentType = new int[SIZE];
    private final int[] sentTick = new int[SIZE];

    private static final int[] offsets = offsets();
    private static final int near = nearCount();

    private final Map<BlockState, Integer> ids = new IdentityHashMap<>();
    private final Vision vision;
    private boolean all; // whether see-all is on in this tick
    private ClientLevel level;
    private String world;
    private String dimension;
    private long visit;
    private int tick;
    private int nextNear;
    private int nextFar;
    private long nextRay;

    // what goes into the next message
    private final Map<Integer, Integer> listed = new java.util.HashMap<>();
    private JsonArray types = new JsonArray();
    private JsonArray cells = new JsonArray();
    private int count;

    public Seen(Vision vision) {
        this.vision = vision;
        forget();
    }

    /** Sends everything anew, for a Node that has just connected or another vision mode, and drops what was not sent yet. */
    public void forget() {
        Arrays.fill(sentType, -1);
        clearMessage();
    }

    /** The player came into a server, also from another one behind the same address. The level that follows is a new world. */
    public void joined() {
        visit = Math.max(visit + 1, System.currentTimeMillis()); // the time, as Node may outlive this game
        level = null;
    }

    /**
     * Which world this is: "single:folder#when it was made" or "server:mark of the address#visit". An address does not tell:
     * another world may be there the next time, or be behind it, so each visit to a server counts as a world of its own. A server can also move the player to another of its worlds without a
     * word, and the only sign is that the game makes the level anew. That counts too, also when it was the same one after all.
     */
    public String world(Minecraft minecraft) {
        if (minecraft.level == level) return world;
        String place = Sight.name(minecraft.level.dimension().identifier());
        if (minecraft.getSingleplayerServer() != null) {
            world = single(minecraft.getSingleplayerServer().getWorldPath(LevelResource.ROOT).normalize());
        } else {
            if (level != null && place.equals(dimension)) visit++;
            // the address itself goes to nobody
            String address = minecraft.getCurrentServer() == null ? null : minecraft.getCurrentServer().ip;
            world = "server:" + ServerMark.of(address, minecraft.gameDirectory.toPath()) + "#" + visit;
        }
        level = minecraft.level;
        dimension = place;
        forget();
        return world;
    }

    /** By its folder, and by when that was made: a world can be deleted and another made under its name. */
    private static String single(Path folder) {
        String name = "single:" + folder.getFileName();
        try {
            return name + "#" + Files.readAttributes(folder, BasicFileAttributes.class).creationTime().toMillis();
        } catch (IOException e) {
            return name;
        }
    }

    private static int[] offsets() {
        java.util.List<int[]> list = new java.util.ArrayList<>();
        for (int x = -FAR; x <= FAR; x++) {
            for (int z = -FAR; z <= FAR; z++) {
                for (int y = -DOWN; y <= UP; y++) if (x * x + z * z <= FAR * FAR) list.add(new int[] {x, y, z});
            }
        }
        list.sort(java.util.Comparator.comparingInt(at -> at[0] * at[0] + at[1] * at[1] + at[2] * at[2]));
        int[] all = new int[list.size() * 3];
        for (int i = 0; i < list.size(); i++) System.arraycopy(list.get(i), 0, all, i * 3, 3);
        return all;
    }

    private static int nearCount() {
        int n = 0;
        while (n < offsets.length && offsets[n] * offsets[n] + offsets[n + 1] * offsets[n + 1] + offsets[n + 2] * offsets[n + 2] <= NEAR * NEAR) n += 3;
        return n;
    }

    /**
     * Looks for a moment.
     * @param turning the head turns fast, so entities are told every tick: some would be half across the view otherwise
     * @return the message for Node, or null when there is nothing new
     */
    public JsonObject tick(Minecraft minecraft, boolean turning) {
        world(minecraft);
        tick++;
        all = vision.seesAll();
        long start = System.nanoTime();
        Sight sight = Sight.now();
        BlockPos eye = BlockPos.containing(sight.eye);
        BlockPos.MutableBlockPos pos = new BlockPos.MutableBlockPos();
        nextNear = look(sight, eye, pos, 0, near, nextNear, start + NANOS_PER_TICK / 2);
        if (!all) rays(sight, start + NANOS_PER_TICK * 3 / 4);
        nextFar = look(sight, eye, pos, near, offsets.length, nextFar, start + NANOS_PER_TICK);
        JsonArray entities = !turning && tick % ENTITIES_EVERY != 0 ? null : all ? Everything.entities(ENTITIES_ALL) : sight.entities();
        JsonArray tags = entities == null || all ? null : Tags.read(minecraft, sight); // see-all knows more than they say
        return message(entities, tags, sight.eye);
    }

    /** Goes on over a part of the blocks around, once round at most. */
    private int look(Sight sight, BlockPos eye, BlockPos.MutableBlockPos pos, int from, int to, int next, long until) {
        int i = Math.max(from, next);
        for (int n = from; n < to; n += 3) {
            if (count >= MOST_PER_TICK || (n & 15) == 0 && System.nanoTime() > until) return i;
            pos.set(eye.getX() + offsets[i], eye.getY() + offsets[i + 1], eye.getZ() + offsets[i + 2]);
            i = i + 3 >= to ? from : i + 3;
            if (!all && !sight.near(pos) || !sight.loaded(pos)) continue;
            BlockState state = level.getBlockState(pos);
            if (isSent(pos, id(state)) || !all && !state.isAir() && buried(level, pos)) continue;
            if (all || sight.sees(pos, state)) record(sight, pos, state);
        }
        return i;
    }

    /** Whether full blocks close it in on all sides. */
    static boolean buried(ClientLevel level, BlockPos pos) {
        return level.getBlockState(pos.above()).isSolidRender() && level.getBlockState(pos.below()).isSolidRender()
            && level.getBlockState(pos.north()).isSolidRender() && level.getBlockState(pos.south()).isSolidRender()
            && level.getBlockState(pos.west()).isSolidRender() && level.getBlockState(pos.east()).isSolidRender();
    }

    /** Rays spread evenly over the view, for what is further away. */
    private void rays(Sight sight, long until) {
        for (int i = 0; i < RAYS_PER_TICK && count < MOST_PER_TICK && System.nanoTime() < until; i++) {
            nextRay++;
            // each next one falls in the widest gap the ones before left
            double x = nextRay * 0.7548776662466927 % 1 * 2 - 1;
            double y = nextRay * 0.5698402909980532 % 1 * 2 - 1;
            sight.follow(sight.towards(x, y, RAY), (pos, state) -> record(sight, pos, state));
        }
    }

    private int id(BlockState state) {
        return ids.computeIfAbsent(state, key -> ids.size());
    }

    private static int slot(long at) {
        long mixed = at * 0x9E3779B97F4A7C15L;
        return (int) (mixed >>> 46);
    }

    private boolean isSent(BlockPos pos, int id) {
        long at = pos.asLong();
        int slot = slot(at);
        return sentType[slot] == id && sentAt[slot] == at && tick - sentTick[slot] < (all ? FRESH_ALL : FRESH);
    }

    /** Notes a block that is seen. Only call it for one that is, or with see-all. */
    void record(Sight sight, BlockPos pos, BlockState state) {
        int id = id(state);
        if (sight.level != level || isSent(pos, id)) return;
        long at = pos.asLong();
        int slot = slot(at);
        sentAt[slot] = at;
        sentType[slot] = id;
        sentTick[slot] = tick;
        Integer index = listed.get(id);
        if (index == null) {
            index = types.size();
            listed.put(id, index);
            types.add(sight.kind(pos, state));
        }
        cells.add(index);
        cells.add(pos.getX());
        cells.add(pos.getY());
        cells.add(pos.getZ());
        count++;
    }

    private void clearMessage() {
        listed.clear();
        types = new JsonArray();
        cells = new JsonArray();
        count = 0;
    }

    /** {event, world, dimension, types: [a block without its place], cells: [type, x, y, z, type, ...], entities, tags, eye}. eye is where the tags were seen from */
    private JsonObject message(JsonArray entities, JsonArray tags, Vec3 from) {
        if (count == 0 && (entities == null || entities.isEmpty() && (tags == null || tags.isEmpty()))) return null;
        JsonObject message = new JsonObject();
        message.addProperty("event", "seen");
        message.addProperty("world", world);
        message.addProperty("dimension", dimension);
        message.add("types", types);
        message.add("cells", cells);
        if (entities != null) message.add("entities", entities);
        if (tags != null && !tags.isEmpty()) {
            JsonArray eye = new JsonArray();
            eye.add(Reader.round(from.x));
            eye.add(Reader.round(from.y));
            eye.add(Reader.round(from.z));
            message.add("tags", tags);
            message.add("eye", eye);
        }
        clearMessage();
        return message;
    }
}
