package mindcraftplus.client.reader;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.EquipmentSlot;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.Mob;
import net.minecraft.world.entity.TamableAnimal;
import net.minecraft.world.entity.animal.bee.Bee;
import net.minecraft.world.entity.animal.equine.AbstractHorse;
import net.minecraft.world.entity.animal.wolf.Wolf;
import net.minecraft.world.entity.decoration.ArmorStand;
import net.minecraft.world.entity.monster.Creeper;
import net.minecraft.world.entity.monster.EnderMan;
import net.minecraft.world.entity.monster.Enemy;
import net.minecraft.world.item.ItemStack;

/**
 * What a look at a creature in view tells about it: that it is a pet, angry, drawing a bow, about to blow up. Only call it for one
 * that is seen. What a player cannot see of it, such as its health, is not here.
 */
final class Looks {
    private static final EquipmentSlot[] WORN = {EquipmentSlot.HEAD, EquipmentSlot.CHEST, EquipmentSlot.LEGS, EquipmentSlot.FEET};

    private Looks() {}

    static void describe(Entity entity, JsonObject json) {
        if (entity.hasCustomName() && entity.getCustomName() != null) json.addProperty("name_tag", entity.getCustomName().getString());
        if (!(entity instanceof LivingEntity living) || entity instanceof ArmorStand) return;
        json.addProperty("living", true);
        json.addProperty("width", Reader.round(entity.getBbWidth()));
        if (entity instanceof Enemy) json.addProperty("enemy", true);
        if (living.isBaby()) json.addProperty("baby", true);
        if (entity instanceof TamableAnimal pet && pet.isTame() || entity instanceof AbstractHorse horse && horse.isTamed()) json.addProperty("tame", true);
        if (entity instanceof Mob mob && mob.isLeashed()) json.addProperty("leashed", true);
        if (angry(entity)) json.addProperty("angry", true);
        if (living.deathTime > 0 || living.isDeadOrDying()) json.addProperty("dying", true);
        if (living.isUsingItem()) json.addProperty("using", living.getTicksUsingItem()); // a bow is drawn, a shield is up
        if (entity instanceof Creeper creeper && creeper.getSwelling(1) > 0) json.addProperty("swelling", Reader.round(creeper.getSwelling(1)));
        if (living.displayFireAnimation()) json.addProperty("burning", true);
        JsonArray wears = new JsonArray();
        for (EquipmentSlot slot : WORN) {
            ItemStack stack = living.getItemBySlot(slot);
            if (!stack.isEmpty()) wears.add(Sight.name(BuiltInRegistries.ITEM.getKey(stack.getItem())));
        }
        if (!wears.isEmpty()) json.add("wears", wears);
        if (!living.getMainHandItem().isEmpty()) json.addProperty("holds", Sight.name(BuiltInRegistries.ITEM.getKey(living.getMainHandItem().getItem())));
    }

    /** Raised arms, red eyes, an open mouth. */
    private static boolean angry(Entity entity) {
        return entity instanceof EnderMan enderman && enderman.isCreepy() || entity instanceof Wolf wolf && wolf.isAngry()
            || entity instanceof Bee bee && bee.isAngry() || entity instanceof Mob mob && mob.isAggressive();
    }
}
