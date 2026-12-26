package mindcraftplus.client.reader;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import net.minecraft.client.Minecraft;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Holder;
import net.minecraft.core.component.DataComponents;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.world.entity.player.Inventory;
import net.minecraft.world.food.FoodProperties;
import net.minecraft.world.item.BlockItem;
import net.minecraft.world.item.CrossbowItem;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.LightLayer;
import net.minecraft.world.item.enchantment.Enchantment;
import net.minecraft.world.item.enchantment.ItemEnchantments;

/** The player's own state, which a player always knows: position, health, inventory. */
public final class Reader {
    private Reader() {}

    static double round(double value) {
        return Math.round(value * 1000) / 1000.0;
    }

    /** The highest of these levels of light that is reached, or 0. */
    private static int step(int light, int some, int full) {
        return light >= full ? full : light >= some ? some : 0;
    }

    public static JsonObject self(Minecraft minecraft) {
        LocalPlayer player = minecraft.player;
        JsonObject state = new JsonObject();
        state.addProperty("x", round(player.getX()));
        state.addProperty("y", round(player.getY()));
        state.addProperty("z", round(player.getZ()));
        state.addProperty("eye", round(player.getEyeY()));
        state.addProperty("yaw", round(player.getYRot()));
        state.addProperty("pitch", round(player.getXRot()));
        state.addProperty("on_ground", player.onGround());
        state.addProperty("in_water", player.isInWater());
        state.addProperty("in_lava", player.isInLava());
        state.addProperty("on_fire", player.isOnFire());
        state.addProperty("climbing", player.onClimbable());
        state.addProperty("air", player.getAirSupply());
        state.addProperty("health", round(player.getHealth()));
        state.addProperty("charge", round(player.getAttackStrengthScale(0))); // of the weapon, 1 when it is ready
        if (player.isUsingItem()) state.addProperty("using", player.getTicksUsingItem()); // eats, blocks or draws a bow, for so many ticks
        state.addProperty("food", player.getFoodData().getFoodLevel());
        state.addProperty("dead", player.isDeadOrDying());
        state.addProperty("dimension", Sight.name(minecraft.level.dimension().identifier()));
        // how bright it is where the eyes are: with the night in it, and what daylight there is by day. As a person tells it, so not the
        // exact number: dark, dim or bright, and under the sky, under trees or away from both
        BlockPos eyes = BlockPos.containing(player.getEyePosition());
        state.addProperty("light", step(minecraft.level.getMaxLocalRawBrightness(eyes), 4, 10));
        state.addProperty("sky", step(minecraft.level.getBrightness(LightLayer.SKY, eyes), 9, 15));
        state.addProperty("gamemode", minecraft.gameMode.getPlayerMode().getName());
        return state;
    }

    /** [{slot, name, count, block, food, nutrition, loaded, uses, uses_left, enchants}]. block, food, nutrition and loaded when it can be placed, eaten or drunk, fills the hunger bar, and is a loaded crossbow. uses for what wears out. enchants: {name: level}, as its label shows. 0-8 hotbar, 9-35 inventory, 36-39 boots to helmet, 40 off hand. */
    public static JsonObject inventory(Minecraft minecraft) {
        Inventory inventory = minecraft.player.getInventory();
        JsonArray items = new JsonArray();
        for (int slot = 0; slot < inventory.getContainerSize(); slot++) {
            ItemStack stack = inventory.getItem(slot);
            if (stack.isEmpty()) continue;
            JsonObject item = new JsonObject();
            item.addProperty("slot", slot);
            item.addProperty("name", Sight.name(BuiltInRegistries.ITEM.getKey(stack.getItem())));
            item.addProperty("count", stack.getCount());
            if (stack.getComponentsPatch().isEmpty()) item.addProperty("plain", true); // no name, enchantment or wear
            if (stack.getItem() instanceof BlockItem) item.addProperty("block", true);
            if (stack.has(DataComponents.CONSUMABLE)) item.addProperty("food", true);
            FoodProperties fills = stack.get(DataComponents.FOOD);
            if (fills != null) item.addProperty("nutrition", fills.nutrition());
            if (stack.getItem() instanceof CrossbowItem && CrossbowItem.isCharged(stack)) item.addProperty("loaded", true);
            if (stack.isDamageableItem()) {
                item.addProperty("uses", stack.getMaxDamage());
                item.addProperty("uses_left", stack.getMaxDamage() - stack.getDamageValue());
            }
            ItemEnchantments enchantments = stack.get(DataComponents.ENCHANTMENTS);
            if (enchantments != null && !enchantments.isEmpty()) {
                JsonObject levels = new JsonObject();
                for (Holder<Enchantment> one : enchantments.keySet()) one.unwrapKey().ifPresent(key -> levels.addProperty(Sight.name(key.identifier()), enchantments.getLevel(one)));
                item.add("enchants", levels);
            }
            items.add(item);
        }
        JsonObject result = new JsonObject();
        result.add("items", items);
        result.addProperty("selected", inventory.getSelectedSlot());
        return result;
    }
}
