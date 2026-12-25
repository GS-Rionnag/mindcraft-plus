package mindcraftplus.client.reader;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.chunk.LevelChunkSection;
import net.minecraft.world.level.chunk.status.ChunkStatus;
import net.minecraft.world.phys.Vec3;

/**
 * What the client has loaded, through walls too. Only for see-all: whoever calls this has to ask Vision first. It reads
 * blocks and entities, and nothing of what is in a chest.
 */
public final class Everything {
    private static final long NANOS_PER_TICK = 4_000_000;
    private static final int LISTED_PER_TYPE = 24;
    private static final int LISTED_OPEN = 128; // to choose from: many are in caves with no way in
    private static final int SIDE = 16;

    private Everything() {}

    /** The blocks at these positions, those that are loaded. */
    public static JsonArray blocksAt(List<BlockPos> positions, Seen memory) {
        Sight sight = Sight.now();
        JsonArray blocks = new JsonArray();
        for (BlockPos pos : positions) {
            if (!sight.loaded(pos)) continue;
            BlockState state = sight.level.getBlockState(pos);
            blocks.add(sight.describe(pos, state));
            memory.record(sight, pos, state);
        }
        return blocks;
    }

    /** The entities that are loaded, invisible ones too, nearest first. */
    public static JsonArray entities(int most) {
        Minecraft minecraft = Minecraft.getInstance();
        List<Entity> all = new ArrayList<>();
        for (Entity entity : minecraft.level.entitiesForRendering()) if (entity != minecraft.player) all.add(entity);
        all.sort(Comparator.comparingDouble(entity -> entity.distanceToSqr(minecraft.player)));
        JsonArray list = new JsonArray();
        for (Entity entity : all.subList(0, Math.min(most, all.size()))) list.add(Sight.describe(entity));
        return list;
    }

    /** All blocks of one name. */
    private static final class Type {
        final int most;
        int count;
        final List<BlockPos> nearest = new ArrayList<>(); // sorted
        final List<Double> away = new ArrayList<>();

        Type(int most) {
            this.most = most;
        }

        double worst() {
            return nearest.size() < most ? Double.MAX_VALUE : away.getLast();
        }

        void add(BlockPos pos, double distance) {
            int at = away.size();
            while (at > 0 && away.get(at - 1) > distance) at--;
            nearest.add(at, pos);
            away.add(at, distance);
            if (nearest.size() <= most) return;
            nearest.removeLast();
            away.removeLast();
        }
    }

    /** Looks for the nearest blocks of each type around the player, column by column from the inside outwards. */
    public static final class Look implements Work {
        private static final int MOST_ENTITIES = 200;

        private final double range;
        private final Set<String> only;
        private final boolean open;
        private final Seen memory;
        private final Vec3 from;
        private final ClientLevel level;
        private final List<int[]> columns = new ArrayList<>();
        private final Map<String, Type> types = new HashMap<>();
        private final Map<BlockState, Type> ofState = new IdentityHashMap<>();
        private final Map<BlockState, Boolean> wanted = new IdentityHashMap<>();
        private int column;
        private int section;

        /**
         * @param only names of blocks, or null for all. With names it ends as soon as there can be no nearer ones.
         * @param open lists only blocks with a side that is not closed in by others. All are counted.
         */
        public Look(double range, Set<String> only, boolean open, Seen memory) {
            this.range = range;
            this.only = only;
            this.open = open;
            this.memory = memory;
            from = Minecraft.getInstance().player.getEyePosition();
            level = Minecraft.getInstance().level;
            if (only != null && only.isEmpty()) return; // only the entities
            int x = (int) Math.floor(from.x) >> 4;
            int z = (int) Math.floor(from.z) >> 4;
            int around = (int) (range / SIDE) + 1;
            for (int dx = -around; dx <= around; dx++) {
                for (int dz = -around; dz <= around; dz++) {
                    if (level.getChunkSource().hasChunk(x + dx, z + dz) && toColumn(x + dx, z + dz) <= range) columns.add(new int[] {x + dx, z + dz});
                }
            }
            columns.sort(Comparator.comparingDouble(at -> toColumn(at[0], at[1])));
        }

        private static double gap(double at, int low) {
            return Math.max(0, Math.max(low - at, at - low - SIDE));
        }

        private double toColumn(int x, int z) {
            return Math.hypot(gap(from.x, x * SIDE), gap(from.z, z * SIDE));
        }

        /** The names of blocks repeat by the thousand, and working one out makes texts. */
        private boolean isWanted(BlockState state) {
            return wanted.computeIfAbsent(state, key -> only.contains(Sight.name(BuiltInRegistries.BLOCK.getKey(key.getBlock()))));
        }

        private Type type(BlockState state) {
            return ofState.computeIfAbsent(state,
                key -> types.computeIfAbsent(Sight.name(BuiltInRegistries.BLOCK.getKey(key.getBlock())), name -> new Type(open ? LISTED_OPEN : LISTED_PER_TYPE)));
        }

        @Override
        public boolean tick() {
            long until = System.nanoTime() + NANOS_PER_TICK;
            if (Minecraft.getInstance().level != level) return true;
            while (column < columns.size()) {
                int[] at = columns.get(column);
                if (only != null && types.size() == only.size() && types.values().stream().allMatch(type -> type.worst() <= toColumn(at[0], at[1]))) break;
                LevelChunk chunk = level.getChunkSource().getChunk(at[0], at[1], ChunkStatus.FULL, false);
                LevelChunkSection[] sections = chunk == null ? new LevelChunkSection[0] : chunk.getSections();
                while (section < sections.length) {
                    if (System.nanoTime() > until) return false;
                    look(sections[section], at[0] * SIDE, (level.getMinSectionY() + section) * SIDE, at[1] * SIDE);
                    section++;
                }
                section = 0;
                column++;
            }
            Sight sight = Sight.now();
            for (Type type : types.values()) for (BlockPos pos : type.nearest) memory.record(sight, pos, level.getBlockState(pos));
            return true;
        }

        private void look(LevelChunkSection part, int x0, int y0, int z0) {
            if (part.hasOnlyAir() || only != null && !part.maybeHas(this::isWanted)) return;
            double near = Math.hypot(Math.hypot(gap(from.x, x0), gap(from.z, z0)), gap(from.y, y0));
            if (near > range) return;
            BlockState last = null;
            Type type = null;
            for (int y = 0; y < SIDE; y++) {
                for (int z = 0; z < SIDE; z++) {
                    for (int x = 0; x < SIDE; x++) {
                        BlockState state = part.getBlockState(x, y, z);
                        if (state != last) { // the same ones mostly lie together
                            last = state;
                            type = state.isAir() || only != null && !isWanted(state) ? null : type(state);
                        }
                        if (type == null) continue;
                        type.count++;
                        if (near >= type.worst()) continue;
                        double dx = x0 + x + 0.5 - from.x;
                        double dy = y0 + y + 0.5 - from.y;
                        double dz = z0 + z + 0.5 - from.z;
                        double distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
                        if (distance >= type.worst()) continue;
                        BlockPos pos = new BlockPos(x0 + x, y0 + y, z0 + z);
                        if (!open || !Seen.buried(level, pos)) type.add(pos, distance);
                    }
                }
            }
        }

        /** The same as of a look over the view: {blocks: {type: {count, nearest: [[x, y, z], ...]}}, entities: [...]} */
        @Override
        public JsonObject result() {
            JsonObject blocks = new JsonObject();
            types.forEach((name, type) -> blocks.add(name, Sight.listed(type.count, type.nearest)));
            JsonObject result = new JsonObject();
            result.add("blocks", blocks);
            result.add("entities", entities(MOST_ENTITIES));
            return result;
        }
    }

    /** Tells Node of every block in a box, air too, by way of what it remembers. */
    public static final class Region implements Work {
        private static final int CELLS_PER_TICK = 5000;
        private static final long REGION_NANOS = 2_000_000;

        private final BlockPos low;
        private final int width;
        private final int depth;
        private final long cells;
        private final Seen memory;
        private final ClientLevel level = Minecraft.getInstance().level;
        private long next;

        /** @throws IllegalArgumentException when it is too large */
        public Region(BlockPos one, BlockPos other, long most, Seen memory) {
            low = new BlockPos(Math.min(one.getX(), other.getX()), Math.min(one.getY(), other.getY()), Math.min(one.getZ(), other.getZ()));
            width = Math.abs(one.getX() - other.getX()) + 1;
            depth = Math.abs(one.getZ() - other.getZ()) + 1;
            cells = (long) width * depth * (Math.abs(one.getY() - other.getY()) + 1);
            if (cells > most) throw new IllegalArgumentException("That is more than " + most + " blocks");
            this.memory = memory;
        }

        @Override
        public boolean tick() {
            if (Minecraft.getInstance().level != level) return true;
            long until = System.nanoTime() + REGION_NANOS;
            Sight sight = Sight.now();
            BlockPos.MutableBlockPos pos = new BlockPos.MutableBlockPos();
            for (int n = 0; next < cells; n++, next++) {
                if (n >= CELLS_PER_TICK || (n & 63) == 0 && System.nanoTime() > until) return false;
                pos.set(low.getX() + (int) (next % width), low.getY() + (int) (next / width / depth), low.getZ() + (int) (next / width % depth));
                if (sight.loaded(pos)) memory.record(sight, pos, level.getBlockState(pos));
            }
            return true;
        }

        @Override
        public JsonObject result() {
            return new JsonObject();
        }
    }
}
