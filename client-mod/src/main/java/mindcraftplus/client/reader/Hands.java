package mindcraftplus.client.reader;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.util.Locale;
import mindcraftplus.client.motor.AimCurve;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.tags.ItemTags;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.player.Inventory;
import net.minecraft.world.item.BowItem;
import net.minecraft.world.item.CrossbowItem;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.BlockGetter;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.EntityHitResult;
import net.minecraft.world.phys.HitResult;
import net.minecraft.world.phys.Vec3;
import net.minecraft.world.phys.shapes.VoxelShape;

/** What one needs to know to use the mouse buttons: what the crosshair is on, where to aim, which tool fits. Only reads. */
public final class Hands {
    private static final double[] ACROSS = {0, 0.35, -0.35, 0.7, -0.7, 0.9, -0.9};

    private Hands() {}

    /** The block the crosshair is on, within reach, or null. For the mod itself: it does not ask whether sight allows it. */
    public static BlockPos targetBlock(Minecraft minecraft) {
        return minecraft.hitResult instanceof BlockHitResult hit && hit.getType() == HitResult.Type.BLOCK ? hit.getBlockPos() : null;
    }

    /** Whether the player holds a bow drawn, which shoots when let go. */
    public static boolean drawsBow(LocalPlayer player) {
        return player.isUsingItem() && player.getUseItem().getItem() instanceof BowItem;
    }

    /** Whether the player holds a crossbow with a bolt in it, which the next click shoots. */
    public static boolean holdsLoadedCrossbow(LocalPlayer player) {
        return CrossbowItem.isCharged(player.getMainHandItem());
    }

    /** Whether a blow with what is in hand also reaches those beside the one that is hit. */
    public static boolean sweeps(LocalPlayer player) {
        return player.getMainHandItem().is(ItemTags.SWORDS);
    }

    /** The block the crosshair is on in the tick that begins now, creatures left out, or null. As targetBlock. */
    public static BlockPos nextTarget(Minecraft minecraft) {
        LocalPlayer player = minecraft.player;
        Vec3 eye = player.getEyePosition();
        Vec3 way = Vec3.directionFromRotation(player.getXRot(), player.getYRot());
        return firstOutline(minecraft.level, eye, eye.add(way.scale(player.blockInteractionRange())));
    }

    /** How much of a block is gone after a tick with what is held, 1 or more when it breaks at once. */
    public static double breakingSpeed(Minecraft minecraft, BlockPos pos) {
        if (pos == null) return 0;
        return isCreative(minecraft) ? 1 : minecraft.level.getBlockState(pos).getDestroyProgress(minecraft.player, minecraft.level, pos);
    }

    public static boolean isCreative(Minecraft minecraft) {
        return minecraft.gameMode.getPlayerMode().getName().equals("creative");
    }

    /** What the crosshair is on, within reach: {block, name}, {entity} or null, which is also said of what sight hides. */
    public static JsonObject target(Minecraft minecraft) {
        JsonObject target = new JsonObject();
        BlockPos pos = targetBlock(minecraft);
        if (pos != null) {
            // the game's crosshair goes through lava and powder snow, and sight does not
            if (!Sight.now().clear(minecraft.hitResult.getLocation(), pos)) return null;
            target.add("block", array(pos));
            target.addProperty("name", Sight.name(BuiltInRegistries.BLOCK.getKey(minecraft.level.getBlockState(pos).getBlock())));
            return target;
        }
        if (minecraft.hitResult instanceof EntityHitResult hit) {
            Entity entity = hit.getEntity();
            if (entity.isInvisibleTo(minecraft.player) || !Sight.now().clear(hit.getLocation(), null)) return null;
            target.addProperty("entity", entity.getId());
            return target;
        }
        return null;
    }

    /**
     * How a block that is seen, or with see-all any that is loaded, breaks: {ticks, needs_tool, tools: [{slot, speed, correct, wears}]}. ticks is with what is held now,
     * and missing when that never breaks it. needs_tool: it drops nothing without a correct one. Empty when it is not seen.
     */
    public static JsonObject dig(Minecraft minecraft, BlockPos pos, boolean seesAll) {
        JsonObject answer = new JsonObject();
        ClientLevel level = minecraft.level;
        Sight sight = Sight.now();
        if (!sight.loaded(pos)) return answer;
        BlockState state = level.getBlockState(pos);
        if (!seesAll && !sight.sees(pos, state)) return answer;
        float progress = state.getDestroyProgress(minecraft.player, level, pos);
        if (progress > 0 && state.getDestroySpeed(level, pos) >= 0) answer.addProperty("ticks", (int) Math.ceil(1 / progress));
        answer.addProperty("needs_tool", state.requiresCorrectToolForDrops());
        JsonArray tools = new JsonArray();
        Inventory inventory = minecraft.player.getInventory();
        for (int slot = 0; slot < 36; slot++) {
            ItemStack stack = inventory.getItem(slot);
            JsonObject tool = new JsonObject();
            tool.addProperty("slot", slot);
            tool.addProperty("speed", stack.isEmpty() ? 1 : stack.getDestroySpeed(state));
            tool.addProperty("correct", !stack.isEmpty() && stack.isCorrectToolForDrops(state));
            tool.addProperty("wears", !stack.isEmpty() && stack.isDamageableItem());
            tools.add(tool);
        }
        answer.add("tools", tools);
        return answer;
    }

    /**
     * Where to aim to have the crosshair on a block, within reach: {x, y, z, side, room}, the good point that takes the least
     * turning. When something the crosshair cannot pass is
     * in front of every part that is seen, such as tall grass, {behind: [x, y, z], name} says what. Empty when no part is
     * seen, or none within reach.
     * @param side the side it has to be, as in "up", or null for any
     */
    public static JsonObject part(Minecraft minecraft, BlockPos pos, String side) {
        JsonObject answer = new JsonObject();
        ClientLevel level = minecraft.level;
        LocalPlayer player = minecraft.player;
        Sight sight = Sight.now();
        if (!sight.loaded(pos)) return answer;
        VoxelShape shape = level.getBlockState(pos).getShape(level, pos);
        if (shape.isEmpty()) return answer;
        Vec3 eye = player.getEyePosition();
        double reach = player.blockInteractionRange() - 0.1;
        AABB box = shape.bounds().move(pos);
        Vec3 half = new Vec3(box.getXsize() / 2, box.getYsize() / 2, box.getZsize() / 2);
        BlockPos behind = null;
        double best = Double.MAX_VALUE;
        for (Direction direction : Direction.values()) {
            String name = direction.toString().toLowerCase(Locale.ROOT);
            if (side != null && !side.equals(name)) continue;
            Vec3 normal = new Vec3(direction.getStepX(), direction.getStepY(), direction.getStepZ());
            Vec3 face = box.getCenter().add(normal.multiply(half));
            if (eye.subtract(face).dot(normal) <= 0) continue;
            for (double a : ACROSS) {
                for (double b : ACROSS) {
                    Vec3 across = switch (direction.getAxis()) {
                        case X -> new Vec3(0, a, b);
                        case Y -> new Vec3(a, 0, b);
                        case Z -> new Vec3(a, b, 0);
                    };
                    Vec3 point = face.add(across.multiply(half));
                    Vec3 look = point.subtract(eye);
                    Vec3 into = point.add(look.normalize().scale(0.05));
                    BlockHitResult hit = shape.clip(eye, into, pos);
                    if (hit == null || look.length() > reach || !sight.inView(point) || !sight.clear(into, pos)) continue;
                    if (side != null && hit.getDirection() != direction) continue;
                    // the least turning, in degrees, but not to an edge, nor to a side seen nearly along it
                    double edge = Math.max(Math.abs(a), Math.abs(b));
                    double yaw = Math.toDegrees(Math.atan2(-look.x, look.z)) - player.getYRot();
                    double pitch = Math.toDegrees(-Math.atan2(look.y, Math.hypot(look.x, look.z))) - player.getXRot();
                    double cost = Math.hypot(AimCurve.wrap(yaw), pitch)
                        + (edge > 0.8 ? 25 : edge > 0.5 ? 4 : 0) + 10 * (1 + look.normalize().dot(normal));
                    if (cost >= best) continue;
                    BlockPos first = firstOutline(level, eye, into);
                    if (!pos.equals(first)) {
                        if (behind == null) behind = first;
                        continue;
                    }
                    best = cost;
                    answer.addProperty("x", point.x);
                    answer.addProperty("y", point.y);
                    answer.addProperty("z", point.z);
                    answer.addProperty("side", name);
                    // how far one may be off without leaving it, for the aim
                    answer.addProperty("room", Math.clamp((1 - edge) * box.getSize() / 2 * 0.7, 0.01, 0.1));
                }
            }
        }
        if (best == Double.MAX_VALUE && behind != null) {
            answer.add("behind", array(behind));
            answer.addProperty("name", Sight.name(BuiltInRegistries.BLOCK.getKey(level.getBlockState(behind).getBlock())));
        }
        return answer;
    }

    /** The block the crosshair would be on: the first with an outline on the way, which plants and glass have too. */
    private static BlockPos firstOutline(ClientLevel level, Vec3 from, Vec3 to) {
        return BlockGetter.traverseBlocks(from, to, level,
            (world, pos) -> world.getBlockState(pos).getShape(world, pos).clip(from, to, pos) == null ? null : pos.immutable(),
            world -> null);
    }

    private static JsonArray array(BlockPos pos) {
        JsonArray at = new JsonArray();
        at.add(pos.getX());
        at.add(pos.getY());
        at.add(pos.getZ());
        return at;
    }
}
