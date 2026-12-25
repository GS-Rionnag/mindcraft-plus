package mindcraftplus.dev;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import net.fabricmc.fabric.api.entity.event.v1.ServerLivingEntityEvents;
import net.fabricmc.fabric.api.event.player.AttackEntityCallback;
import net.fabricmc.fabric.api.event.player.PlayerBlockBreakEvents;
import net.minecraft.client.Minecraft;
import net.minecraft.core.component.DataComponents;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.world.InteractionResult;
import net.minecraft.world.damagesource.DamageSource;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.EquipmentSlot;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.ai.attributes.Attributes;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.component.ItemAttributeModifiers;
import net.minecraft.world.phys.EntityHitResult;
import net.minecraft.world.phys.Vec3;

/**
 * Writes down what happened to and through the player that no single tick shows: blows, harm and broken blocks, each with the tick
 * of the world. Blows are taken from the world, which decides what they do, and where they were aimed from the client.
 */
final class Happenings {
    private static final int MOST = 50_000; // in case nobody asks for them
    private static JsonArray list = new JsonArray();
    /** The blow that is being dealt. Only the thread of the world uses it. */
    private static JsonObject blow;
    private static LivingEntity struck;
    private static float health_before;
    /** Of the player, before the harm that is being done. What the events give is the harm before armour. */
    private static float own_health;
    /** The entity last struck, which counts as a foe whatever it is. */
    static volatile int struck_id = -1;

    private Happenings() { }

    static synchronized JsonArray take() {
        JsonArray taken = list;
        list = new JsonArray();
        return taken;
    }

    private static synchronized void add(JsonObject one) {
        if (list.size() < MOST) list.add(one);
    }

    static double round(double value, int to) {
        return (double) Math.round(value * to) / to;
    }

    private static String name(Entity entity) {
        return BuiltInRegistries.ENTITY_TYPE.getKey(entity.getType()).getPath();
    }

    private static String name(ItemStack stack) {
        return stack.isEmpty() ? "hand" : BuiltInRegistries.ITEM.getKey(stack.getItem()).getPath();
    }

    private static JsonObject one(String kind, Entity where) {
        JsonObject made = new JsonObject();
        made.addProperty("kind", kind);
        made.addProperty("tick", where.level().getGameTime());
        made.addProperty("wall", System.currentTimeMillis());
        return made;
    }

    static void watch() {
        AttackEntityCallback.EVENT.register((player, level, hand, entity, hit) -> {
            if (level.isClientSide()) aimed(player, entity);
            else dealt(player, entity);
            return InteractionResult.PASS;
        });
        ServerLivingEntityEvents.ALLOW_DAMAGE.register((entity, source, amount) -> {
            if (entity instanceof Player) own_health = entity.getHealth() + entity.getAbsorptionAmount();
            return true;
        });
        ServerLivingEntityEvents.AFTER_DAMAGE.register((entity, source, base, taken, blocked) -> {
            if (entity instanceof Player) harmed(entity, source, own_health - entity.getHealth() - entity.getAbsorptionAmount(), blocked);
            else landed(entity, source, false);
        });
        ServerLivingEntityEvents.AFTER_DEATH.register((entity, source) -> {
            if (entity instanceof Player) harmed(entity, source, own_health, false);
            else landed(entity, source, true);
        });
        PlayerBlockBreakEvents.AFTER.register((level, player, pos, state, block_entity) -> {
            JsonObject broke = one("broke", player);
            broke.addProperty("block", BuiltInRegistries.BLOCK.getKey(state.getBlock()).getPath());
            JsonArray at = new JsonArray();
            for (int value : new int[] {pos.getX(), pos.getY(), pos.getZ()}) at.add(value);
            broke.add("at", at);
            add(broke);
        });
    }

    /** Where on the body the crosshair was. */
    private static void aimed(Player player, Entity entity) {
        JsonObject aim = one("aim", player);
        aim.addProperty("id", entity.getId());
        var box = entity.getBoundingBox();
        Vec3 at = Minecraft.getInstance().hitResult instanceof EntityHitResult hit ? hit.getLocation() : box.getCenter();
        aim.addProperty("distance", round(player.getEyePosition().distanceTo(at), 100));
        aim.addProperty("height", round((at.y - box.minY) / box.getYsize(), 100)); // 0 at the feet, 1 at the top of the head
        add(aim);
    }

    private static void dealt(Player player, Entity entity) {
        blow = null;
        if (!(entity instanceof LivingEntity target)) return;
        ItemStack weapon = player.getMainHandItem();
        float charge = player.getAttackStrengthScale(0.5F);
        // as Player.canCriticalAttack, which is private
        boolean critical = charge > 0.9F && player.fallDistance > 0 && !player.onGround() && !player.onClimbable() && !player.isInWater()
            && !player.isMobilityRestricted() && !player.isPassenger() && !player.isSprinting();
        blow = one("blow", player);
        blow.addProperty("id", entity.getId());
        blow.addProperty("foe", name(entity));
        blow.addProperty("weapon", name(weapon));
        blow.addProperty("strength", round(player.getAttributeValue(Attributes.ATTACK_DAMAGE), 100));
        blow.addProperty("speed", round(player.getAttributeValue(Attributes.ATTACK_SPEED), 100));
        ItemStack best = weapon;
        for (int i = 0; i < 9; i++) if (strength(player.getInventory().getItem(i)) > strength(best)) best = player.getInventory().getItem(i);
        if (best != weapon) {
            blow.addProperty("stronger", name(best));
            blow.addProperty("stronger_strength", round(strength(best), 100));
        }
        blow.addProperty("charge", round(charge, 100));
        blow.addProperty("critical", critical);
        blow.addProperty("health", round(target.getHealth(), 10));
        blow.addProperty("most_health", round(target.getMaxHealth(), 10));
        blow.addProperty("damage", 0); // until the world says otherwise: soon after another blow it does nothing
        blow.addProperty("killed", false);
        struck = target;
        health_before = target.getHealth() + target.getAbsorptionAmount();
        struck_id = entity.getId();
        add(blow);
    }

    private static double strength(ItemStack stack) {
        return stack.getOrDefault(DataComponents.ATTRIBUTE_MODIFIERS, ItemAttributeModifiers.EMPTY).compute(Attributes.ATTACK_DAMAGE, 1, EquipmentSlot.MAINHAND);
    }

    private static void landed(LivingEntity entity, DamageSource source, boolean killed) {
        if (blow == null || entity != struck || !(source.getDirectEntity() instanceof Player)) return;
        synchronized (Happenings.class) {
            blow.addProperty("damage", round(Math.max(0, health_before - (killed ? 0 : entity.getHealth() + entity.getAbsorptionAmount())), 10));
            if (killed) blow.addProperty("killed", true);
        }
    }

    private static void harmed(LivingEntity player, DamageSource source, float lost, boolean blocked) {
        JsonObject harm = one("harm", player);
        harm.addProperty("damage", round(Math.max(0, lost), 10));
        harm.addProperty("cause", source.getMsgId());
        if (source.getEntity() != null) harm.addProperty("by", name(source.getEntity()));
        if (blocked) harm.addProperty("blocked", true);
        add(harm);
    }
}
