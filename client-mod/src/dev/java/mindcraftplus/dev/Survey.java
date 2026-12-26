package mindcraftplus.dev;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.tags.BlockTags;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.phys.AABB;

/**
 * A map of the land, for choosing where a test is to be. It makes the chunks it looks at. Row after row from x and z on, size wide and deep:
 * height is the y of the highest ground, water how deep it is under water, tree the logs that stand on it, and top the number of
 * its block in names.
 */
final class Survey {
    private Survey() { }

    static void make(MinecraftServer server, JsonObject request, JsonObject answer) {
        if (server == null) throw new IllegalStateException("no world is open");
        int x = request.get("x").getAsInt(), z = request.get("z").getAsInt(), size = request.get("size").getAsInt();
        JsonArray height = new JsonArray(), water = new JsonArray(), tree = new JsonArray(), top = new JsonArray();
        List<String> names = new ArrayList<>();
        server.submit(() -> {
            ServerLevel level = server.overworld();
            BlockPos.MutableBlockPos at = new BlockPos.MutableBlockPos();
            for (int dz = 0; dz < size; dz++) for (int dx = 0; dx < size; dx++) {
                at.set(x + dx, 0, z + dz);
                level.getChunk(at); // made, if it was not there
                at.setY(level.getHeight(Heightmap.Types.MOTION_BLOCKING_NO_LEAVES, at.getX(), at.getZ()) - 1);
                int logs = 0, deep = 0;
                // down through trees and water to the ground
                while (at.getY() > level.getMinY()) {
                    var state = level.getBlockState(at);
                    if (state.is(BlockTags.LOGS)) logs++;
                    else if (!state.getFluidState().isEmpty()) deep++;
                    else if (!state.is(BlockTags.LEAVES) && !state.getCollisionShape(level, at).isEmpty()) break;
                    at.setY(at.getY() - 1);
                }
                String name = BuiltInRegistries.BLOCK.getKey(level.getBlockState(at).getBlock()).getPath();
                if (!names.contains(name)) names.add(name);
                height.add(at.getY());
                water.add(deep);
                tree.add(logs);
                top.add(names.indexOf(name));
            }
        }).join();
        answer.add("height", height);
        answer.add("water", water);
        answer.add("tree", tree);
        answer.add("top", top);
        JsonArray listed = new JsonArray();
        names.forEach(listed::add);
        answer.add("names", listed);
    }

    /** Whether a piece of the world is what it was: a hash of every block from one corner to the other, and the creatures and things in it. */
    static void digest(MinecraftServer server, JsonObject request, JsonObject answer) {
        if (server == null) throw new IllegalStateException("no world is open");
        BlockPos from = corner(request, "from"), to = corner(request, "to");
        List<String> creatures = new ArrayList<>();
        JsonArray columns = new JsonArray(); // one number for each, to see where two worlds differ
        JsonArray bare = new JsonArray(); // what is in each from where up, without trees and plants, whose places the game itself does not always give alike
        answer.addProperty("hash", server.submit(() -> {
            ServerLevel level = server.overworld();
            MessageDigest hash;
            try {
                hash = MessageDigest.getInstance("SHA-256");
            } catch (NoSuchAlgorithmException e) {
                throw new IllegalStateException(e);
            }
            BlockPos.MutableBlockPos at = new BlockPos.MutableBlockPos();
            for (int z = from.getZ(); z <= to.getZ(); z++) for (int x = from.getX(); x <= to.getX(); x++) {
                StringBuilder column = new StringBuilder(), ground = new StringBuilder();
                String last = "";
                for (int y = from.getY(); y <= to.getY(); y++) {
                    var state = level.getBlockState(at.set(x, y, z));
                    column.append(state);
                    boolean plant = state.is(BlockTags.LOGS) || state.is(BlockTags.LEAVES) || state.getFluidState().isEmpty() && state.canBeReplaced() || state.is(BlockTags.FLOWERS);
                    // under a tree grass is dirt
                    String name = plant ? "air" : state.is(BlockTags.DIRT) || state.is(net.minecraft.world.level.block.Blocks.GRASS_BLOCK) ? "dirt" : state.toString().replaceAll("Block\\{minecraft:|\\}", "");
                    if (!name.equals(last)) ground.append(y).append(' ').append(name).append(';');
                    last = name;
                }
                bare.add(ground.toString());
                hash.update(column.toString().getBytes(StandardCharsets.UTF_8));
                columns.add(column.toString().hashCode());
            }
            for (var one : level.getEntities((net.minecraft.world.entity.Entity) null, AABB.encapsulatingFullBlocks(from, to), one -> !(one instanceof Player)))
                creatures.add(BuiltInRegistries.ENTITY_TYPE.getKey(one.getType()).getPath() + " " + one.blockPosition().toShortString());
            return HexFormat.of().formatHex(hash.digest());
        }).join());
        JsonArray listed = new JsonArray();
        creatures.stream().sorted().forEach(listed::add);
        answer.add("creatures", listed);
        answer.add("columns", columns);
        answer.add("bare", bare);
    }

    private static BlockPos corner(JsonObject request, String name) {
        JsonArray at = request.getAsJsonArray(name);
        return new BlockPos(at.get(0).getAsInt(), at.get(1).getAsInt(), at.get(2).getAsInt());
    }
}
