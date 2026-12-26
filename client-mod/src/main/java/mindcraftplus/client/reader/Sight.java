package mindcraftplus.client.reader;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.function.BiConsumer;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.resources.Identifier;
import net.minecraft.tags.BlockTags;
import net.minecraft.tags.FluidTags;
import net.minecraft.world.effect.MobEffects;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.NeutralMob;
import net.minecraft.world.entity.decoration.ArmorStand;
import net.minecraft.world.entity.item.ItemEntity;
import net.minecraft.world.entity.monster.EnderMan;
import net.minecraft.world.entity.monster.Enemy;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.level.BlockGetter;
import net.minecraft.world.level.block.AbstractBannerBlock;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.HalfTransparentBlock;
import net.minecraft.world.level.block.IronBarsBlock;
import net.minecraft.world.level.block.SignBlock;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.BlockStateProperties;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.Vec3;
import net.minecraft.world.phys.shapes.VoxelShape;

/**
 * What the player can see right now. Something is seen when it is inside the field of view and range, and a ray from
 * the eye reaches some part of it. Everything the mod says about the world comes from here, so what is not seen never
 * leaves the mod, unless the owner has switched to see-all (Everything). In doubt it says "not seen": a ray stops at leaves, for instance, though they have holes.
 */
public final class Sight {
    private static final int COLUMNS = 144;
    private static final int ROWS = 81;
    private static final long NANOS_PER_TICK = 4_000_000;
    private static final int LISTED_PER_TYPE = 24;

    final ClientLevel level;
    private final LocalPlayer player;
    final Vec3 eye;
    private final Vec3 forward;
    private final Vec3 right;
    private final Vec3 up;
    private final double tanUp;
    private final double tanSide;
    private final double range;

    private Sight(Minecraft minecraft) {
        level = minecraft.level;
        player = minecraft.player;
        eye = player.getEyePosition();
        double yaw = Math.toRadians(player.getYRot());
        double pitch = Math.toRadians(player.getXRot());
        forward = new Vec3(-Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
        right = new Vec3(-Math.cos(yaw), 0, -Math.sin(yaw));
        up = new Vec3(-Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch), Math.cos(yaw) * Math.sin(pitch));
        int width = minecraft.getWindow().getWidth();
        int height = minecraft.getWindow().getHeight();
        double aspect = width > 0 && height > 0 ? (double) width / height : 16.0 / 9;
        tanUp = Math.tan(Math.toRadians(minecraft.gameRenderer.getMainCamera().getFov()) / 2);
        tanSide = tanUp * aspect;
        range = Math.min(minecraft.options.getEffectiveRenderDistance() * 16.0, clearDistance(player));
    }

    public static Sight now() {
        return new Sight(Minecraft.getInstance());
    }

    /** How many degrees one sees to either side of the middle of the view. */
    public double halfWidth() {
        return Math.toDegrees(Math.atan(tanSide));
    }

    /** How far one can see through what is over the eyes. Rounded down from the game's fog. */
    private static double clearDistance(LocalPlayer player) {
        if (player.isEyeInFluid(FluidTags.LAVA)) return 1;
        if (player.isInPowderSnow) return 1;
        if (player.hasEffect(MobEffects.BLINDNESS)) return 4;
        if (player.hasEffect(MobEffects.DARKNESS)) return 12;
        if (player.isUnderWater()) return 24;
        return Double.MAX_VALUE;
    }

    boolean inView(Vec3 point) {
        return point.distanceToSqr(eye) <= range * range && onScreen(point);
    }

    /** Whether it is between the edges of the screen, at any distance. */
    boolean onScreen(Vec3 point) {
        Vec3 to = point.subtract(eye);
        double depth = to.dot(forward);
        return depth > 0
            && Math.abs(to.dot(right)) <= depth * tanSide && Math.abs(to.dot(up)) <= depth * tanUp;
    }

    /** Whether a block can be in view at all, to leave out most of them quickly. */
    boolean near(BlockPos pos) {
        double x = pos.getX() + 0.5 - eye.x;
        double y = pos.getY() + 0.5 - eye.y;
        double z = pos.getZ() + 0.5 - eye.z;
        // the ball around the block, against the four sides of the view
        double depth = x * forward.x + y * forward.y + z * forward.z + 0.87;
        return depth > 0
            && Math.abs(x * right.x + z * right.z) <= depth * tanSide + 0.87 * (1 + tanSide)
            && Math.abs(x * up.x + y * up.y + z * up.z) <= depth * tanUp + 0.87 * (1 + tanUp);
    }

    /** The end of a ray through the view. x and y go from -1 to 1, from the left and the bottom edge. */
    Vec3 towards(double x, double y, double most) {
        Vec3 direction = forward.add(right.scale(x * tanSide)).add(up.scale(y * tanUp)).normalize();
        return eye.add(direction.scale(Math.min(most, range)));
    }

    /** Gives every block a ray from the eye reaches, air too, up to the one that ends it. */
    void follow(Vec3 end, BiConsumer<BlockPos, BlockState> reached) {
        BlockGetter.traverseBlocks(eye, end, level, (world, pos) -> {
            if (!loaded(pos)) return Boolean.TRUE;
            BlockState state = world.getBlockState(pos);
            if (state.isAir() || !state.getFluidState().isEmpty() || state.getShape(world, pos).clip(eye, end, pos) != null) reached.accept(pos, state);
            return stops(state, pos, eye, end) ? Boolean.TRUE : null;
        }, world -> null);
    }

    /**
     * Whether nothing opaque is between the eye and the point, leaving out the block at target itself. A chunk that is not there
     * reads as air, but the game may not draw what is behind it, so nothing is clear through one.
     */
    boolean clear(Vec3 point, BlockPos target) {
        return BlockGetter.traverseBlocks(eye, point, level,
            (world, pos) -> pos.equals(target) ? Boolean.TRUE : !hasChunk(pos) || stops(world.getBlockState(pos), pos, eye, point) ? Boolean.FALSE : null,
            world -> Boolean.TRUE);
    }

    /** Whether a ray ends at this block. */
    private boolean stops(BlockState state, BlockPos pos, Vec3 from, Vec3 to) {
        if (state.isAir()) return false;
        if (state.getFluidState().is(FluidTags.LAVA) || state.is(Blocks.POWDER_SNOW)
            || state.is(Blocks.END_PORTAL) || state.is(Blocks.END_GATEWAY)) return true;
        if (state.getBlock() instanceof HalfTransparentBlock || state.getBlock() instanceof IronBarsBlock) return false;
        boolean flat = state.getBlock() instanceof SignBlock || state.getBlock() instanceof AbstractBannerBlock;
        if (!flat && !state.canOcclude() && state.getCollisionShape(level, pos).isEmpty()) return false; // water, plants, torches
        return state.getShape(level, pos).clip(from, to, pos) != null;
    }

    boolean loaded(BlockPos pos) {
        return level.isInsideBuildHeight(pos.getY()) && hasChunk(pos);
    }

    private boolean hasChunk(BlockPos pos) {
        return level.getChunkSource().hasChunk(pos.getX() >> 4, pos.getZ() >> 4);
    }

    boolean sees(BlockPos pos, BlockState state) {
        VoxelShape shape = state.getShape(level, pos);
        if (shape.isEmpty()) { // air or a liquid: seen when the eye reaches into it
            Vec3 middle = Vec3.atCenterOf(pos);
            for (double height : new double[] {0, 0.35, -0.35}) {
                Vec3 point = middle.add(0, height, 0);
                if (inView(point) && clear(point, pos)) return true;
            }
            return false;
        }
        AABB box = shape.bounds().move(pos);
        if (box.contains(eye)) return true; // none of its sides faces who stands in it, as in tall grass
        for (Direction side : Direction.values()) {
            Vec3 normal = new Vec3(side.getStepX(), side.getStepY(), side.getStepZ());
            Vec3 half = new Vec3(box.getXsize() / 2, box.getYsize() / 2, box.getZsize() / 2);
            Vec3 face = box.getCenter().add(normal.multiply(half));
            if (eye.subtract(face).dot(normal) <= 0) continue; // the far side
            for (double a : new double[] {0, 0.8, -0.8}) {
                for (double b : new double[] {0, 0.8, -0.8}) {
                    Vec3 across = switch (side.getAxis()) {
                        case X -> new Vec3(0, a, b);
                        case Y -> new Vec3(a, 0, b);
                        case Z -> new Vec3(a, b, 0);
                    };
                    Vec3 point = face.add(across.multiply(half));
                    if (!inView(point)) continue;
                    // a little further, into the block: the box around stairs has corners where there is nothing
                    Vec3 into = point.add(point.subtract(eye).normalize().scale(0.05));
                    if (shape.clip(eye, into, pos) != null && clear(into, pos)) return true;
                }
            }
        }
        return false;
    }

    /** The blocks at these positions, those of them that are seen. The others are left out. */
    public JsonArray blocksAt(List<BlockPos> positions, Seen memory) {
        JsonArray seen = new JsonArray();
        for (BlockPos pos : positions) {
            if (!loaded(pos)) continue;
            BlockState state = level.getBlockState(pos);
            if (!sees(pos, state)) continue;
            seen.add(describe(pos, state));
            memory.record(this, pos, state);
        }
        return seen;
    }

    JsonObject describe(BlockPos pos, BlockState state) {
        JsonObject block = kind(pos, state);
        block.addProperty("x", pos.getX());
        block.addProperty("y", pos.getY());
        block.addProperty("z", pos.getZ());
        return block;
    }

    /** What a block is, without where it is. */
    JsonObject kind(BlockPos pos, BlockState state) {
        JsonObject block = new JsonObject();
        block.addProperty("name", name(BuiltInRegistries.BLOCK.getKey(state.getBlock())));
        // the space it takes up for a body, as heights within the block. Left out when one can walk through it
        VoxelShape collision = state.getCollisionShape(level, pos);
        if (!collision.isEmpty()) {
            block.addProperty("bottom", collision.min(Direction.Axis.Y));
            block.addProperty("top", collision.max(Direction.Axis.Y));
        }
        if (!state.getFluidState().isEmpty()) block.addProperty("liquid", true);
        if (state.getFluidState().isSource()) block.addProperty("source", true);
        if (state.is(BlockTags.CLIMBABLE)) block.addProperty("climbable", true);
        state.getOptionalValue(BlockStateProperties.OPEN).ifPresent(open -> block.addProperty("open", open));
        state.getOptionalValue(BlockStateProperties.HORIZONTAL_FACING).ifPresent(facing -> block.addProperty("facing", String.valueOf(facing)));
        state.getOptionalValue(BlockStateProperties.DOUBLE_BLOCK_HALF).ifPresent(half -> block.addProperty("half", String.valueOf(half)));
        state.getOptionalValue(BlockStateProperties.HALF).ifPresent(half -> block.addProperty("half", String.valueOf(half)));
        // which way a chest is joined to the other half of a double one, false for a small one. One sees that by its lid
        state.getOptionalValue(BlockStateProperties.CHEST_TYPE).ifPresent(type -> {
            Direction facing = state.getOptionalValue(BlockStateProperties.HORIZONTAL_FACING).orElseThrow();
            switch (String.valueOf(type).toLowerCase(Locale.ROOT)) {
                case "left" -> block.addProperty("joined", String.valueOf(facing.getClockWise()));
                case "right" -> block.addProperty("joined", String.valueOf(facing.getCounterClockWise()));
                default -> block.addProperty("joined", false);
            }
        });
        return block;
    }

    boolean sees(Entity entity) {
        if (entity.isInvisibleTo(player)) return false;
        AABB box = entity.getBoundingBox();
        Vec3 middle = box.getCenter();
        double most = box.getYsize() * 0.45;
        for (Vec3 point : List.of(middle, middle.add(0, most, 0), middle.add(0, -most, 0))) {
            if (inView(point) && clear(point, null)) return true;
        }
        return false;
    }

    /** A creature that is seen now, or null. */
    private Entity seen(int id) {
        for (Entity entity : level.entitiesForRendering()) {
            if (entity.getId() == id) return entity != player && sees(entity) ? entity : null;
        }
        return null;
    }

    /** The space a creature takes up, or null when it is not seen now. */
    public AABB creature(int id) {
        Entity entity = seen(id);
        return entity == null ? null : entity.getBoundingBox();
    }

    /** What is told of a creature, or null when it is not seen now. */
    public JsonObject creatureNow(int id) {
        Entity entity = seen(id);
        return entity == null ? null : describe(entity);
    }

    /** Whether it still shows the red of the last hit. Another does nothing until that is over. */
    public boolean stillHurt(int id) {
        return seen(id) instanceof LivingEntity living && living.hurtTime > 0;
    }

    /** Whether nothing else is between the eye and a point on a creature: no block, not even grass, and no other creature or thing. */
    public boolean first(int id, Vec3 point) {
        for (Entity entity : level.entitiesForRendering()) {
            if (entity == player || entity.getId() == id) continue;
            AABB box = entity.getBoundingBox();
            if (box.contains(eye) || box.clip(eye, point).isPresent()) return false;
        }
        return open(point);
    }

    private static final double SWEEP = 1.1, SWEEP_UP = 0.35, SWEEP_FROM = 3.1; // blocks. The game has 1, 0.25 and, from the player, 3

    /**
     * Whether a sword that hits a creature would sweep over somebody it must not, seen or not. The one answer here about what is not seen: it only holds a
     * blow back, and must never be told to anybody. An enemy does not count, unless it has a name or was calm until now.
     * @param known those who may be hit. One to spare is not among them: he may have walked on since he was last seen
     */
    public boolean bystander(AABB creature, Set<Integer> known) {
        // where the game sweeps, with little room: a wider space holds back blows that would reach nobody, such as behind a wall
        AABB space = creature.inflate(SWEEP, SWEEP_UP, SWEEP);
        Entity me = player; // the check of what the mod uses knows these reads as those of any entity
        for (Entity entity : level.entitiesForRendering()) {
            if (entity == player || known.contains(entity.getId()) || !(entity instanceof LivingEntity living) || entity instanceof ArmorStand || living.isDeadOrDying()) continue;
            if (entity instanceof Enemy && !(entity instanceof NeutralMob) && !entity.hasCustomName()) continue;
            if (space.intersects(entity.getBoundingBox()) && me.distanceToSqr(entity) < SWEEP_FROM * SWEEP_FROM && !me.isAlliedTo(entity)) return true; // nor does it reach the own pets
        }
        return false;
    }

    /** Whether no block is between the eye and a point, not even grass: what a click would meet. */
    public boolean open(Vec3 point) {
        return BlockGetter.traverseBlocks(eye, point, level,
            (world, pos) -> world.getBlockState(pos).getShape(world, pos).clip(eye, point, pos) != null ? Boolean.FALSE : null,
            world -> Boolean.TRUE);
    }

    /** Whether something that flies gets from one point to another: no block that stops an arrow. */
    public boolean flies(Vec3 from, Vec3 to) {
        return BlockGetter.traverseBlocks(from, to, level,
            (world, pos) -> world.getBlockState(pos).getCollisionShape(world, pos).clip(from, to, pos) != null ? Boolean.FALSE : null,
            world -> Boolean.TRUE);
    }

    /** The height of the ground close below the feet of the player, or minus infinity. With some room to the sides, for the next step. */
    public double floor(AABB player) {
        AABB below = new AABB(player.minX - 0.25, player.minY - 1, player.minZ - 0.25, player.maxX + 0.25, player.minY + 0.01, player.maxZ + 0.25);
        double floor = Double.NEGATIVE_INFINITY;
        for (BlockPos pos : BlockPos.betweenClosed(BlockPos.containing(below.minX, below.minY - 1, below.minZ), BlockPos.containing(below.maxX, below.maxY, below.maxZ))) {
            for (AABB box : level.getBlockState(pos).getCollisionShape(level, pos).toAabbs()) {
                AABB there = box.move(pos.getX(), pos.getY(), pos.getZ());
                if (there.intersects(below) && there.maxY <= below.maxY) floor = Math.max(floor, there.maxY);
            }
        }
        return floor;
    }

    /** The eyes of the endermen in view, which one must not look into. */
    public List<Vec3> stares() {
        List<Vec3> eyes = new ArrayList<>();
        for (Entity entity : level.entitiesForRendering()) if (entity instanceof EnderMan && sees(entity)) eyes.add(entity.getEyePosition());
        return eyes;
    }

    /** The entities in view, nearest first. */
    public JsonArray entities() {
        List<Entity> seen = new ArrayList<>();
        for (Entity entity : level.entitiesForRendering()) if (entity != player && sees(entity)) seen.add(entity);
        seen.sort(Comparator.comparingDouble(entity -> entity.distanceToSqr(player)));
        JsonArray list = new JsonArray();
        for (Entity entity : seen) list.add(describe(entity));
        return list;
    }

    static JsonObject describe(Entity entity) {
        JsonObject json = new JsonObject();
        json.addProperty("id", entity.getId());
        json.addProperty("type", name(BuiltInRegistries.ENTITY_TYPE.getKey(entity.getType())));
        if (entity instanceof Player) json.addProperty("player", entity.getName().getString());
        if (entity instanceof ItemEntity item) json.addProperty("item", name(BuiltInRegistries.ITEM.getKey(item.getItem().getItem())));
        json.addProperty("x", Reader.round(entity.getX()));
        json.addProperty("y", Reader.round(entity.getY()));
        json.addProperty("z", Reader.round(entity.getZ()));
        json.addProperty("height", Reader.round(entity.getBbHeight()));
        Looks.describe(entity, json);
        return json;
    }

    /** {count, nearest: [[x, y, z], ...]} */
    static JsonObject listed(int count, List<BlockPos> positions) {
        JsonArray nearest = new JsonArray();
        for (BlockPos pos : positions) {
            JsonArray at = new JsonArray();
            at.add(pos.getX());
            at.add(pos.getY());
            at.add(pos.getZ());
            nearest.add(at);
        }
        JsonObject type = new JsonObject();
        type.addProperty("count", count);
        type.add("nearest", nearest);
        return type;
    }

    static String name(Identifier id) {
        return id.getNamespace().equals("minecraft") ? id.getPath() : id.toString();
    }

    /**
     * Looks over the whole view with a grid of rays, a few milliseconds of it per tick. For a search they go all over the view
     * from the beginning, so that what is in it is noticed soon, and also while the head turns: line by line, most of the view
     * would have gone by before the rays came to it. Otherwise they go line by line, which takes a fraction of the time, since
     * each ray meets what the one before it did.
     */
    public static final class Sweep implements Work {
        private final double range;
        private final Map<BlockPos, String> found = new HashMap<>();
        private final Seen memory;
        private final Wanted wanted;
        private final boolean search;
        private int next;
        private static final int[] order = order();

        /**
         * @param wanted what is looked for, to look at that first, or null
         * @param search whether something is looked for, and the head may turn meanwhile
         */
        public Sweep(double range, Wanted wanted, boolean search, Seen memory) {
            this.range = range;
            this.wanted = wanted;
            this.search = search;
            this.memory = memory;
        }

        /** Every place of the grid once, each next one in the widest gap the ones before left. */
        private static int[] order() {
            int[] order = new int[COLUMNS * ROWS];
            boolean[] taken = new boolean[order.length];
            int count = 0;
            for (long n = 1; count < order.length; n++) {
                int place = (int) (n * 0.7548776662466927 % 1 * COLUMNS) + (int) (n * 0.5698402909980532 % 1 * ROWS) * COLUMNS;
                if (taken[place]) continue;
                taken[place] = true;
                order[count++] = place;
            }
            return order;
        }

        @Override
        public boolean tick() {
            Sight sight = now();
            long start = System.nanoTime();
            if (wanted != null) {
                wanted.look(sight, (pos, state) -> {
                    memory.record(sight, pos, state);
                    found.putIfAbsent(pos, name(BuiltInRegistries.BLOCK.getKey(state.getBlock())));
                });
            }
            while (next < COLUMNS * ROWS) {
                if ((next & 63) == 0 && System.nanoTime() - start > NANOS_PER_TICK) return false;
                int place = search ? order[next] : next;
                double x = ((place % COLUMNS) + 0.5) / COLUMNS * 2 - 1;
                double y = 1 - ((place / COLUMNS) + 0.5) / ROWS * 2;
                next++;
                sight.follow(sight.towards(x, y, range), (pos, state) -> {
                    memory.record(sight, pos, state);
                    if (!state.isAir()) found.computeIfAbsent(pos.immutable(), at -> name(BuiltInRegistries.BLOCK.getKey(state.getBlock())));
                });
            }
            return true;
        }

        /** {blocks: {type: {count, nearest: [[x, y, z], ...]}}, entities: [...]} */
        @Override
        public JsonObject result() {
            Sight sight = now();
            Map<String, List<BlockPos>> byType = new HashMap<>();
            found.forEach((pos, name) -> byType.computeIfAbsent(name, key -> new ArrayList<>()).add(pos));
            JsonObject blocks = new JsonObject();
            byType.forEach((name, positions) -> {
                positions.sort(Comparator.comparingDouble(pos -> Vec3.atCenterOf(pos).distanceToSqr(sight.eye)));
                blocks.add(name, listed(positions.size(), positions.subList(0, Math.min(LISTED_PER_TYPE, positions.size()))));
            });
            JsonObject result = new JsonObject();
            result.add("blocks", blocks);
            result.add("entities", sight.entities());
            return result;
        }
    }
}
