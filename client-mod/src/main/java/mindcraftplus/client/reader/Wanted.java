package mindcraftplus.client.reader;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.BiConsumer;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.chunk.LevelChunkSection;
import net.minecraft.world.level.chunk.status.ChunkStatus;
import net.minecraft.world.phys.Vec3;

/**
 * What somebody looks for with their eyes open for just that. While the head turns, a single block crosses the screen in a
 * third of a second, and rays spread over the whole view can miss it. So the blocks of the wanted types around the player are
 * looked at first, each with rays of its own.
 *
 * Where they are is known here only to aim those rays. It never leaves this class: look() gives only those that Sight sees
 * now, by the same rule as for all else, and nothing tells that there are others.
 */
public final class Wanted {
    private static final long FINDING_NANOS = 1_000_000; // in a tick
    private static final long LOOKING_NANOS = 1_500_000;
    private static final int MOST = 512; // the nearest. Of what there is more of, the rays over the view meet some in any case
    private static final long FRESH_NANOS = 1_000_000_000; // then it finds anew, as blocks come and go
    private static final int SIDE = 16;

    private final Set<String> names;
    private final double range;
    private final ClientLevel level;
    private final Vec3 from;
    private final long began = System.nanoTime();
    private final Map<BlockState, Boolean> wanted = new IdentityHashMap<>();
    private final List<int[]> columns = new ArrayList<>();
    private final List<BlockPos> places = new ArrayList<>();
    private int column;
    private int section;
    private int next;

    public Wanted(Set<String> names, double range) {
        this.names = names;
        this.range = range;
        Sight sight = Sight.now();
        level = sight.level;
        from = sight.eye;
        int x = (int) Math.floor(from.x) >> 4;
        int z = (int) Math.floor(from.z) >> 4;
        int around = (int) (range / SIDE) + 1;
        for (int dx = -around; dx <= around; dx++) {
            for (int dz = -around; dz <= around; dz++) {
                if (toColumn(x + dx, z + dz) <= range) columns.add(new int[] {x + dx, z + dz});
            }
        }
        columns.sort(Comparator.comparingDouble(at -> toColumn(at[0], at[1])));
    }

    /** Whether this is the same search from the same place, which can go on with what it has found. */
    public boolean fits(Set<String> others, double otherRange) {
        Sight sight = Sight.now();
        return System.nanoTime() - began < FRESH_NANOS && sight.level == level && otherRange == range && others.equals(names) && sight.eye.distanceTo(from) < 0.5;
    }

    private static double gap(double at, int low) {
        return Math.max(0, Math.max(low - at, at - low - SIDE));
    }

    private double toColumn(int x, int z) {
        return Math.hypot(gap(from.x, x * SIDE), gap(from.z, z * SIDE));
    }

    private boolean isWanted(BlockState state) {
        return wanted.computeIfAbsent(state, key -> names.contains(Sight.name(BuiltInRegistries.BLOCK.getKey(key.getBlock()))));
    }

    /** Goes on finding where such blocks are, the nearest columns first. */
    private void find() {
        long until = System.nanoTime() + FINDING_NANOS;
        while (column < columns.size() && places.size() < MOST) {
            int[] at = columns.get(column);
            LevelChunk chunk = level.getChunkSource().getChunk(at[0], at[1], ChunkStatus.FULL, false);
            LevelChunkSection[] sections = chunk == null ? new LevelChunkSection[0] : chunk.getSections();
            while (section < sections.length) {
                if (System.nanoTime() > until) return;
                find(sections[section], at[0] * SIDE, (level.getMinSectionY() + section) * SIDE, at[1] * SIDE);
                section++;
            }
            section = 0;
            column++;
        }
    }

    private void find(LevelChunkSection part, int x0, int y0, int z0) {
        if (gap(from.y, y0) > range || part.hasOnlyAir() || !part.maybeHas(this::isWanted)) return;
        for (int y = 0; y < SIDE; y++) {
            for (int z = 0; z < SIDE; z++) {
                for (int x = 0; x < SIDE; x++) {
                    if (!isWanted(part.getBlockState(x, y, z))) continue;
                    BlockPos pos = new BlockPos(x0 + x, y0 + y, z0 + z);
                    if (Vec3.atCenterOf(pos).distanceTo(from) <= range && !Seen.buried(level, pos)) places.add(pos);
                }
            }
        }
    }

    /** Gives those that are seen now. It goes on where it stopped in the tick before, once round at most. */
    void look(Sight sight, BiConsumer<BlockPos, BlockState> seen) {
        if (sight.level != level) return;
        find();
        long until = System.nanoTime() + LOOKING_NANOS;
        for (int n = 0; n < places.size() && System.nanoTime() < until; n++) {
            BlockPos pos = places.get(next++ % places.size());
            // its middle has to be on the screen: nobody notices the corner of a block at the edge
            if (!sight.near(pos) || !sight.inView(Vec3.atCenterOf(pos)) || !sight.loaded(pos)) continue;
            BlockState state = level.getBlockState(pos);
            if (isWanted(state) && sight.sees(pos, state)) seen.accept(pos, state);
        }
    }
}
