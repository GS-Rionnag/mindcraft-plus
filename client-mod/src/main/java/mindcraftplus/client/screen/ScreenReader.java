package mindcraftplus.client.screen;

import com.google.gson.JsonArray;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import net.minecraft.client.gui.screens.inventory.AbstractContainerScreen;
import net.minecraft.core.component.DataComponentType;
import net.minecraft.core.component.DataComponents;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.contents.TranslatableContents;
import net.minecraft.world.entity.player.Inventory;
import net.minecraft.world.inventory.AbstractContainerMenu;
import net.minecraft.world.inventory.AbstractCraftingMenu;
import net.minecraft.world.inventory.AbstractFurnaceMenu;
import net.minecraft.world.inventory.InventoryMenu;
import net.minecraft.world.inventory.MerchantMenu;
import net.minecraft.world.inventory.Slot;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.enchantment.ItemEnchantments;
import net.minecraft.world.item.trading.MerchantOffer;

/** What an open inventory screen shows, which its user sees all of. */
final class ScreenReader {
    private ScreenReader() {}

    /**
     * {type, title, named, slots: [{index, container, name, count, max, kind, plain, label}], carried, lit, progress}.
     * type is "inventory" for the player's own, else the game's name for the menu, such as "generic_9x3". Of an empty slot
     * there is only index, container and count 0. kind is the same number for stacks that go together. plain: nothing is
     * special about it, not even wear. A trader's screen also has offers: [{costs: [stack, ...], result: stack, out_of_stock}].
     * label and, with named, title are text that some player may have written.
     */
    static JsonObject read(AbstractContainerScreen<?> screen) {
        AbstractContainerMenu menu = screen.getMenu();
        JsonObject answer = new JsonObject();
        answer.addProperty("type", type(menu));
        answer.addProperty("title", screen.getTitle().getString());
        answer.addProperty("named", !(screen.getTitle().getContents() instanceof TranslatableContents));
        JsonArray slots = new JsonArray();
        for (Slot slot : menu.slots) {
            JsonObject json = stack(slot.getItem());
            json.addProperty("index", slot.index);
            json.addProperty("container", container(menu, slot));
            slots.add(json);
        }
        answer.add("slots", slots);
        answer.add("carried", menu.getCarried().isEmpty() ? JsonNull.INSTANCE : stack(menu.getCarried()));
        if (menu instanceof AbstractFurnaceMenu furnace) {
            answer.addProperty("lit", furnace.isLit());
            answer.addProperty("progress", furnace.getBurnProgress());
        }
        if (menu instanceof MerchantMenu trader) {
            JsonArray offers = new JsonArray();
            for (int i = 0; i < trader.getOffers().size(); i++) offers.add(offer(trader.getOffers().get(i)));
            answer.add("offers", offers);
        }
        return answer;
    }

    /** As the row of the list shows it, with the price as it is now. */
    private static JsonObject offer(MerchantOffer offer) {
        JsonObject json = new JsonObject();
        JsonArray costs = new JsonArray();
        costs.add(stack(offer.getCostA()));
        if (!offer.getCostB().isEmpty()) costs.add(stack(offer.getCostB()));
        json.add("costs", costs);
        json.add("result", stack(offer.getResult()));
        json.addProperty("out_of_stock", offer.isOutOfStock());
        return json;
    }

    static String type(AbstractContainerMenu menu) {
        // the player's own menu has no type, and the game throws when asked for it
        return menu instanceof InventoryMenu ? "inventory" : BuiltInRegistries.MENU.getKey(menu.getType()).getPath();
    }

    /** What a slot is part of. The player's own: hotbar, inventory, armor, offhand. */
    private static String container(AbstractContainerMenu menu, Slot slot) {
        if (slot.container instanceof Inventory) {
            int at = slot.getContainerSlot();
            return at < 9 ? "hotbar" : at < 36 ? "inventory" : at < 40 ? "armor" : "offhand";
        }
        if (menu instanceof AbstractCraftingMenu) return slot.index == 0 ? "result" : "grid";
        if (menu instanceof AbstractFurnaceMenu) return slot.index == 0 ? "input" : slot.index == 1 ? "fuel" : "output";
        if (menu instanceof MerchantMenu) return slot.index == 2 ? "result" : "payment";
        return "container";
    }

    private static JsonObject stack(ItemStack stack) {
        JsonObject json = new JsonObject();
        json.addProperty("count", stack.getCount());
        if (stack.isEmpty()) return json;
        json.addProperty("name", BuiltInRegistries.ITEM.getKey(stack.getItem()).getPath());
        json.addProperty("max", stack.getMaxStackSize());
        json.addProperty("kind", ItemStack.hashItemAndComponents(stack));
        json.addProperty("plain", stack.getComponentsPatch().isEmpty());
        JsonObject enchantments = new JsonObject();
        enchantments(stack, DataComponents.ENCHANTMENTS, enchantments);
        enchantments(stack, DataComponents.STORED_ENCHANTMENTS, enchantments); // of a book
        if (enchantments.size() > 0) json.add("enchantments", enchantments);
        Component label = stack.getCustomName();
        if (label != null) json.addProperty("label", label.getString());
        return json;
    }

    private static void enchantments(ItemStack stack, DataComponentType<ItemEnchantments> kind, JsonObject json) {
        ItemEnchantments all = stack.get(kind);
        if (all == null) return;
        for (var enchantment : all.keySet()) json.addProperty(enchantment.getRegisteredName().replace("minecraft:", ""), all.getLevel(enchantment));
    }
}
