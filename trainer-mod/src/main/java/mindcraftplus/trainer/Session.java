package mindcraftplus.trainer;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.mojang.blaze3d.platform.InputConstants;
import java.io.IOException;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.regex.Pattern;
import mindcraftplus.trainer.mixin.ContainerScreenReader;
import mindcraftplus.trainer.mixin.MouseHandlerReader;
import net.fabricmc.fabric.api.client.keymapping.v1.KeyMappingHelper;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.components.ImageButton;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.gui.screens.inventory.AbstractContainerScreen;
import net.minecraft.client.gui.screens.inventory.AbstractFurnaceScreen;
import net.minecraft.client.gui.screens.inventory.ContainerScreen;
import net.minecraft.client.gui.screens.inventory.CraftingScreen;
import net.minecraft.client.gui.screens.inventory.InventoryScreen;
import net.minecraft.client.gui.screens.inventory.ShulkerBoxScreen;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.world.InteractionHand;
import net.minecraft.world.InteractionResult;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.projectile.ProjectileUtil;
import net.minecraft.world.inventory.AbstractContainerMenu;
import net.minecraft.world.inventory.RecipeBookType;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.EntityHitResult;
import net.minecraft.world.phys.HitResult;
import net.minecraft.world.phys.Vec3;
import net.minecraft.world.phys.shapes.VoxelShape;

/**
 * One recording, from the key that begins it to the key that ends it. Everything is written in the order in which it happened on the game's
 * thread, so what came first is known also where two times are equal. study/read.js reads it and says what each part means: change them together.
 */
final class Session {
    static final int FORMAT = 1;
    // what a part begins with. One that can be the bot's is one higher then
    private static final int BOT = 1;
    private static final int ABOUT = 0x01, SETTINGS = 0x02, KEYS = 0x03, NAME = 0x04;
    private static final int MOVE = 0x10, MOVE_TO = 0x12, BUTTON = 0x14, KEY = 0x16, SCROLL = 0x18, IGNORED = 0x1A, CURSOR = 0x1B;
    private static final int PICTURE = 0x20, TURNED = 0x21, VIEW = 0x22, FREE = 0x23;
    private static final int TICK = 0x30, PAUSE = 0x31, SCREEN = 0x32, SLOT = 0x33, BROKE = 0x34, USED_ON = 0x35, USED = 0x36, HIT = 0x37, USED_ON_CREATURE = 0x38;
    private static final int END = 0x7F;
    // what of a tick is new
    private static final int AT = 1, SPEED = 2, STATE = 4, HEALTH = 8, FOOD = 16, HAND = 32, CROSSHAIR = 64, LOOK = 128, GROUND = 256, HEADROOM = 512, HELD = 1024, CLOCK = 2048;

    private static final long HAND_OVER = 500_000; // microseconds
    private static final double FAR = 128; // blocks, how far it is asked what the person looks at
    private static final double CREATURES = 48; // the same for creatures
    private static final double HIGHEST = 4; // blocks above the feet, from which a ceiling no longer matters
    private static final int CARRIED = -1; // the number of the "slot" at the cursor
    private static final int NOTHING = 0; // the first name

    private final Minecraft minecraft = Minecraft.getInstance();
    private final Disk disk;
    private long time = System.nanoTime() / 1000;
    private long handedOver = time;
    private int ticks;
    private long events; // of the hands. The end says how many there were
    private boolean paused;

    private final Map<Object, Integer> names = new IdentityHashMap<>(); // of blocks, items and creatures
    private int named = 1;
    private Map<InputConstants.Key, Integer> keys = new HashMap<>();
    private Set<InputConstants.Key> inInventories = new HashSet<>(); // those of them that are told while an inventory is open
    private String table = "";
    private Settings settings;

    Session(Path folder, String name, Task task) throws IOException {
        disk = new Disk(folder, name, ".mctr");
        try {
            for (char letter : "MCTRAIN".toCharArray()) disk.u8(letter);
            disk.u8(FORMAT);
            JsonObject about = new JsonObject();
            about.addProperty("task", task.id());
            about.addProperty("began", System.currentTimeMillis());
            disk.u8(ABOUT);
            disk.text(about.toString());
            readKeys();
            settings();
            view();
        } catch (Throwable fault) {
            disk.close(); // or its writer would wait for ever
            throw fault;
        }
    }

    String failed() {
        return disk.failed();
    }

    String name() {
        return disk.name();
    }

    /** Whether the file is finished after the end, which happens beside the game. */
    boolean done() {
        return disk.done();
    }

    void await() {
        disk.await();
    }

    long size() {
        return disk.size();
    }

    int seconds() {
        return ticks / 20;
    }

    void end(String why) {
        ignoreRest();
        timed(END);
        disk.text(why);
        disk.varint(events);
        disk.varint(ticks);
        disk.close();
    }

    private void timed(int part) {
        long now = System.nanoTime() / 1000;
        disk.u8(part);
        disk.varint(now - time);
        time = now;
    }

    /** A name is written when it is first needed, and is a number from then on. */
    private int name(Object of, String text) {
        Integer known = names.get(of);
        if (known != null) return known;
        disk.u8(NAME);
        disk.text(text);
        names.put(of, named);
        return named++;
    }

    private int name(Block block) {
        return name(block, BuiltInRegistries.BLOCK.getKey(block).getPath());
    }

    private int name(Item item) {
        return name(item, BuiltInRegistries.ITEM.getKey(item).getPath());
    }

    /** Its kind. Never what it is called, which can be somebody's name. */
    private int name(EntityType<?> kind) {
        return name(kind, BuiltInRegistries.ENTITY_TYPE.getKey(kind).getPath());
    }

    // ---- the hands ----

    // events that are being handled, by their number, or -1 for one that is not recorded. One can happen within another: a key of the person
    // makes the bot let go of its own
    private int[] handled = new int[16];
    private int depth;
    private double beforeX, beforeY, gatheredX, gatheredY;
    private double cursorX = Double.NaN, cursorY = Double.NaN; // where the reader of the file takes the mouse to be
    private boolean unseen = true; // the game has gathered movements for the next picture that are not in the recording: from before it began, or from a menu

    private void begins(boolean recorded) {
        if (depth == handled.length) handled = Arrays.copyOf(handled, 2 * depth);
        handled[depth++] = recorded ? (int) events++ : -1;
    }

    private void ignored(int event) {
        if (event < 0) return;
        disk.u8(IGNORED);
        disk.varint(events - 1 - event);
    }

    /** The game took what it was handling. */
    void taken() {
        if (depth > 0) depth--;
    }

    /** What is left never came to the game: client-mod kept it. */
    private void ignoreRest() {
        while (depth > 0) ignored(handled[--depth]);
    }

    void move(double x, double y) {
        screen();
        boolean records = !shown.equals(OTHER);
        begins(records);
        if (!records) {
            unseen = true;
            return;
        }
        MouseHandlerReader reader = (MouseHandlerReader) minecraft.mouseHandler;
        beforeX = minecraft.mouseHandler.xpos();
        beforeY = minecraft.mouseHandler.ypos();
        gatheredX = reader.trainer$gatheredX();
        gatheredY = reader.trainer$gatheredY();
        if (beforeX != cursorX || beforeY != cursorY) { // the game put it there, as when it takes the mouse for itself
            disk.u8(CURSOR);
            disk.f64(beforeX);
            disk.f64(beforeY);
        }
        double dx = x - beforeX, dy = y - beforeY;
        int bot = Bot.acts() ? BOT : 0;
        if (dx == (int) dx && dy == (int) dy && beforeX + dx == x && beforeY + dy == y) {
            timed(MOVE + bot);
            disk.signed((int) dx);
            disk.signed((int) dy);
        } else { // some systems give parts of a pixel
            timed(MOVE_TO + bot);
            disk.f64(x);
            disk.f64(y);
        }
        cursorX = x;
        cursorY = y;
    }

    void moved() {
        if (depth == 0) return;
        int event = handled[--depth];
        if (event < 0) return;
        MouseHandlerReader reader = (MouseHandlerReader) minecraft.mouseHandler;
        // the first one after the game took the mouse, or one while another window has it, only says where the mouse is
        boolean counted = reader.trainer$gatheredX() != gatheredX || reader.trainer$gatheredY() != gatheredY
            || minecraft.mouseHandler.xpos() == beforeX && minecraft.mouseHandler.ypos() == beforeY;
        if (!counted) ignored(event);
    }

    void button(int button, int action) {
        screen();
        boolean records = !shown.equals(OTHER);
        begins(records);
        if (!records) return;
        timed(BUTTON + (Bot.acts() ? BOT : 0));
        disk.u8(button);
        disk.u8(action);
    }

    void scroll(double x, double y) {
        screen();
        boolean records = !shown.equals(OTHER);
        begins(records);
        if (!records) return;
        timed(SCROLL + (Bot.acts() ? BOT : 0));
        disk.f32((float) x);
        disk.f32((float) y);
    }

    /** @param action 1 pressed, 0 let go. 2 is the computer repeating a key that is held, which no finger does */
    void key(int action, InputConstants.Key key) {
        screen();
        Integer number = action == 2 || !mayTell(key) ? null : keys.get(key);
        begins(number != null);
        if (number == null) return;
        timed(KEY + (Bot.acts() ? BOT : 0));
        disk.varint(number);
        disk.u8(action);
    }

    /** Only the keys the game uses for something, and not the one that begins and ends this. */
    void readKeys() {
        Map<String, JsonArray> uses = new TreeMap<>();
        Map<String, InputConstants.Key> byName = new HashMap<>();
        for (KeyMapping mapping : minecraft.options.keyMappings) {
            String does = mapping.getName();
            // the letters that do something only together with F3
            if (mapping.isUnbound() || mapping == Trainer.recordKey() || does.startsWith("key.debug.")) continue;
            InputConstants.Key key = KeyMappingHelper.getBoundKeyOf(mapping);
            byName.put(key.getName(), key);
            uses.computeIfAbsent(key.getName(), none -> new JsonArray()).add(does);
        }
        InputConstants.Key escape = InputConstants.Type.KEYSYM.getOrCreate(256); // closes screens, and is not in the options
        byName.put(escape.getName(), escape);
        uses.computeIfAbsent(escape.getName(), none -> new JsonArray()).add("escape");
        Map<InputConstants.Key, Integer> now = new HashMap<>();
        Set<InputConstants.Key> quiet = new HashSet<>();
        JsonArray list = new JsonArray();
        for (Map.Entry<String, JsonArray> use : uses.entrySet()) {
            InputConstants.Key key = byName.get(use.getKey());
            JsonObject one = new JsonObject();
            one.addProperty("key", use.getKey());
            one.add("does", use.getValue());
            now.put(key, list.size());
            list.add(one);
            if (IN_INVENTORIES.matcher(use.getKey()).matches() || key.equals(KeyMappingHelper.getBoundKeyOf(minecraft.options.keyInventory))) quiet.add(key);
        }
        String told = list.toString();
        if (told.equals(table)) return;
        table = told;
        keys = now;
        inInventories = quiet;
        disk.u8(KEYS);
        disk.text(told);
    }

    // ---- screens ----

    private static final String NONE = "", OTHER = "other";
    private Screen last;
    private String shown = NONE;
    private int left, top, scale;

    /** Inventories by name. Of any other screen, such as the chat, it is only said that one is open, and nothing that is done there is recorded. */
    private static String kind(Screen screen) {
        return switch (screen) {
            case null -> NONE;
            case InventoryScreen own -> "inventory";
            case CraftingScreen table -> "crafting";
            case AbstractFurnaceScreen<?> furnace -> "furnace";
            case ContainerScreen chest -> "chest";
            case ShulkerBoxScreen box -> "shulker_box";
            default -> OTHER;
        };
    }

    // beside the key that opens the inventory. No other letters, since another mod may have a field to type in there that cannot be seen from here
    private static final Pattern IN_INVENTORIES = Pattern.compile("key\\.keyboard\\.(escape|(left|right)\\.(shift|control)|[0-9]|q)");

    /** Whether a key may be written down now. In an inventory only a few, and none while something could be typed: when unsure, nothing. */
    private boolean mayTell(InputConstants.Key key) {
        if (shown.equals(NONE)) return true;
        if (shown.equals(OTHER) || !inInventories.contains(key)) return false;
        // what has the focus: nothing, or the button that opens the recipe book. Anything else could be a field
        Object focus = last.getFocused();
        if (focus != null && focus.getClass() != ImageButton.class) return false;
        // an open recipe book has a field to search in
        for (RecipeBookType type : RecipeBookType.values()) if (minecraft.player == null || minecraft.player.getRecipeBook().isOpen(type)) return false;
        return true;
    }

    private void screen() {
        Screen now = minecraft.screen;
        AbstractContainerScreen<?> container = now instanceof AbstractContainerScreen<?> one && !kind(now).equals(OTHER) ? one : null;
        if (now == last && (container == null || ((ContainerScreenReader) container).trainer$left() == left && ((ContainerScreenReader) container).trainer$top() == top
            && minecraft.getWindow().getGuiScale() == scale)) return;
        if (last != null && now == null) readKeys(); // they may have been changed in the options
        boolean same = now != last && kind(now).equals(OTHER) && shown.equals(OTHER); // from one menu to the next
        last = now;
        shown = kind(now);
        if (same) return;
        timed(SCREEN);
        disk.text(shown);
        if (container == null) return;
        left = ((ContainerScreenReader) container).trainer$left();
        top = ((ContainerScreenReader) container).trainer$top();
        scale = minecraft.getWindow().getGuiScale();
        disk.signed(left);
        disk.signed(top);
        disk.varint(scale);
        var slots = container.getMenu().slots;
        disk.varint(slots.size());
        for (var slot : slots) {
            disk.signed(slot.x);
            disk.signed(slot.y);
        }
    }

    // ---- the eyes ----

    private float yaw = Float.NaN, pitch = Float.NaN;

    /** The game turned the player, and not the mouse: a teleport, a new life. */
    private void view() {
        LocalPlayer player = minecraft.player;
        if (player == null || player.getYRot() == yaw && player.getXRot() == pitch) return;
        yaw = player.getYRot();
        pitch = player.getXRot();
        disk.u8(VIEW);
        disk.f32(yaw);
        disk.f32(pitch);
    }

    void turns() {
        screen();
        if (!shown.equals(OTHER)) view();
    }

    /** Once for each picture, right after the mouse has turned the player for it. */
    void turned() {
        ignoreRest();
        LocalPlayer player = minecraft.player;
        if (player != null && !shown.equals(OTHER)) {
            if (unseen) { // so where the view is now cannot come out of what is written
                timed(FREE);
                view();
            } else if (!minecraft.isWindowActive() || !minecraft.mouseHandler.isMouseGrabbed()) {
                timed(FREE);
            } else if (player.getYRot() == yaw && player.getXRot() == pitch) {
                timed(PICTURE);
            } else {
                yaw = player.getYRot();
                pitch = player.getXRot();
                timed(TURNED);
                disk.f32(yaw);
                disk.f32(pitch);
            }
        }
        if (minecraft.screen == null || !shown.equals(OTHER)) unseen = false;
        long now = System.nanoTime() / 1000;
        if (now - handedOver < HAND_OVER) return;
        handedOver = now;
        disk.handOver();
    }

    // ---- the body and what is around it, once a tick ----

    private void settings() {
        Settings now = Settings.now(minecraft);
        if (now.equals(settings)) return;
        settings = now;
        disk.u8(SETTINGS);
        disk.text(now.json().toString());
    }

    void pause(boolean now) {
        if (now == paused) return;
        paused = now;
        timed(PAUSE);
        disk.u8(now ? 1 : 0);
    }

    private double x = Double.NaN, y, z;
    private float speedX = Float.NaN, speedY, speedZ, health = Float.NaN;
    private int state = -1, food = -1, hand = -1, ground = -1, headroom = -1, held = -1;
    private long clock = Long.MIN_VALUE;
    private int aimed, aimedSide;
    private long aimedAt = Long.MIN_VALUE;
    private int looked = -1;
    private float lookedFar;

    void tick() {
        LocalPlayer player = minecraft.player;
        settings();
        screen();
        view();
        slots(player.containerMenu);

        // names have to be written before the tick that uses them
        HitResult hit = minecraft.hitResult;
        int nowAimed = NOTHING, nowSide = 0;
        long nowAt = 0;
        if (hit instanceof EntityHitResult on) {
            nowAimed = name(on.getEntity().getType());
            nowSide = 7;
            nowAt = on.getEntity().getId();
        } else if (hit instanceof BlockHitResult on && on.getType() == HitResult.Type.BLOCK) {
            nowAimed = name(minecraft.level.getBlockState(on.getBlockPos()).getBlock());
            nowSide = on.getDirection().ordinal();
            nowAt = on.getBlockPos().asLong();
        }
        look(player);
        int nowGround = player.onGround() ? name(minecraft.level.getBlockState(player.getOnPos()).getBlock()) : NOTHING;
        int nowHeadroom = headroom(player);
        int nowState = state(player);
        int nowHeld = held();
        int nowHand = player.getInventory().getSelectedSlot();
        int nowFood = player.getFoodData().getFoodLevel();
        long nowClock = minecraft.level.getGameTime();
        Vec3 speed = player.getDeltaMovement();
        float sx = (float) speed.x, sy = (float) speed.y, sz = (float) speed.z;

        int news = 0;
        if (player.getX() != x || player.getY() != y || player.getZ() != z) news |= AT;
        if (sx != speedX || sy != speedY || sz != speedZ) news |= SPEED;
        if (nowState != state) news |= STATE;
        if (player.getHealth() != health) news |= HEALTH;
        if (nowFood != food) news |= FOOD;
        if (nowHand != hand) news |= HAND;
        if (nowAimed != aimed || nowSide != aimedSide || nowAt != aimedAt) news |= CROSSHAIR;
        if (nowLooked != looked || nowFar != lookedFar) news |= LOOK;
        if (nowGround != ground) news |= GROUND;
        if (nowHeadroom != headroom) news |= HEADROOM;
        if (nowHeld != held) news |= HELD;
        if (nowClock != clock + 1) news |= CLOCK;
        timed(TICK);
        disk.varint(news);
        if ((news & AT) != 0) {
            disk.f64(x = player.getX());
            disk.f64(y = player.getY());
            disk.f64(z = player.getZ());
        }
        if ((news & SPEED) != 0) {
            disk.f32(speedX = sx);
            disk.f32(speedY = sy);
            disk.f32(speedZ = sz);
        }
        if ((news & STATE) != 0) disk.varint(state = nowState);
        if ((news & HEALTH) != 0) disk.f32(health = player.getHealth());
        if ((news & FOOD) != 0) disk.u8(food = nowFood);
        if ((news & HAND) != 0) disk.u8(hand = nowHand);
        if ((news & CROSSHAIR) != 0) {
            disk.varint(aimed = nowAimed);
            disk.u8(aimedSide = nowSide);
            aimedAt = nowAt;
            if (nowAimed == NOTHING) { /* on nothing */ }
            else if (nowSide == 7) disk.varint(nowAt);
            else place(BlockPos.of(nowAt));
        }
        if ((news & LOOK) != 0) {
            disk.varint(looked = nowLooked);
            disk.f32(lookedFar = nowFar);
        }
        if ((news & GROUND) != 0) disk.varint(ground = nowGround);
        if ((news & HEADROOM) != 0) disk.u8(headroom = nowHeadroom);
        if ((news & HELD) != 0) disk.varint(held = nowHeld);
        if ((news & CLOCK) != 0) disk.signed(nowClock);
        clock = nowClock;
        ticks++;
    }

    private void place(BlockPos at) {
        disk.signed(at.getX());
        disk.signed(at.getY());
        disk.signed(at.getZ());
    }

    private int nowLooked;
    private float nowFar;

    /** What the middle of the picture is on, however far: the crosshair itself reaches only a few blocks. */
    private void look(LocalPlayer player) {
        Vec3 eye = player.getEyePosition();
        HitResult on = player.pick(FAR, 1, true);
        nowLooked = NOTHING;
        nowFar = 0;
        double far = FAR;
        if (on instanceof BlockHitResult block && on.getType() == HitResult.Type.BLOCK) {
            nowLooked = name(minecraft.level.getBlockState(block.getBlockPos()).getBlock());
            far = eye.distanceTo(on.getLocation());
            nowFar = (float) far;
        }
        double reach = Math.min(far, CREATURES);
        Vec3 ray = player.getViewVector(1).scale(reach);
        EntityHitResult creature = ProjectileUtil.getEntityHitResult(player, eye, eye.add(ray), player.getBoundingBox().expandTowards(ray).inflate(1),
            one -> !one.isSpectator() && one.isPickable(), reach * reach);
        if (creature == null) return;
        nowLooked = name(creature.getEntity().getType());
        nowFar = (float) eye.distanceTo(creature.getLocation());
    }

    /** Sixteenths of a block from the feet to what is above them, or 255 for nothing within four blocks. */
    private int headroom(LocalPlayer player) {
        AABB box = player.getBoundingBox();
        double free = HIGHEST;
        for (VoxelShape shape : minecraft.level.getBlockCollisions(player, box.setMinY(box.maxY - 0.01).setMaxY(player.getY() + HIGHEST)))
            free = Math.min(free, shape.min(Direction.Axis.Y) - player.getY());
        return free < HIGHEST ? Math.max(0, (int) Math.round(free * 16)) : 255;
    }

    private int state(LocalPlayer player) {
        boolean[] all = {player.onGround(), player.isSprinting(), player.isCrouching(), player.isInWater(), player.isUnderWater(), player.isSwimming(), player.onClimbable(),
            player.horizontalCollision, player.verticalCollision && !player.verticalCollisionBelow, player.isUsingItem(), minecraft.gameMode.isDestroying(), player.isPassenger(),
            player.isDeadOrDying(), player.isInLava(), player.minorHorizontalCollision, player.isScoping()};
        int bits = 0;
        for (int i = 0; i < all.length; i++) if (all[i]) bits |= 1 << i;
        return bits;
    }

    /** The keys as the game has them, whoever pressed them. */
    private int held() {
        var options = minecraft.options;
        KeyMapping[] all = {options.keyUp, options.keyDown, options.keyLeft, options.keyRight, options.keyJump, options.keyShift, options.keySprint, options.keyAttack, options.keyUse};
        int bits = 0;
        for (int i = 0; i < all.length; i++) if (all[i].isDown()) bits |= 1 << i;
        return bits;
    }

    // ---- things ----

    private AbstractContainerMenu menu;
    private Item[] items = new Item[0];
    private int[] counts = new int[0];
    private Item carried;
    private int carriedCount;

    private void slots(AbstractContainerMenu now) {
        int size = now.slots.size();
        if (now != menu || items.length != size) { // all of them anew
            menu = now;
            items = new Item[size];
            counts = new int[size];
            slot(-2, null, size);
        }
        for (int i = 0; i < size; i++) {
            ItemStack stack = now.slots.get(i).getItem();
            Item item = stack.isEmpty() ? null : stack.getItem();
            if (item == items[i] && stack.getCount() == counts[i]) continue;
            slot(i, items[i] = item, counts[i] = stack.getCount());
        }
        ItemStack stack = now.getCarried();
        Item item = stack.isEmpty() ? null : stack.getItem();
        if (item == carried && stack.getCount() == carriedCount) return;
        slot(CARRIED, carried = item, carriedCount = stack.getCount());
    }

    private void slot(int number, Item item, int count) {
        int name = item == null ? NOTHING : name(item);
        disk.u8(SLOT);
        disk.signed(number);
        disk.varint(name);
        disk.varint(count);
    }

    void broke(BlockPos at, BlockState was) {
        int name = name(was.getBlock());
        timed(BROKE);
        disk.varint(name);
        place(at);
    }

    void usedOn(InteractionHand hand, BlockHitResult hit, InteractionResult result) {
        BlockPos beside = hit.getBlockPos().relative(hit.getDirection());
        int on = name(minecraft.level.getBlockState(hit.getBlockPos()).getBlock());
        int next = name(minecraft.level.getBlockState(beside).getBlock());
        timed(USED_ON);
        disk.u8(hand.ordinal());
        disk.u8(result.consumesAction() ? 1 : 0);
        place(hit.getBlockPos());
        disk.u8(hit.getDirection().ordinal());
        disk.varint(on);
        disk.varint(next);
    }

    void used(InteractionHand hand, InteractionResult result) {
        timed(USED);
        disk.u8(hand.ordinal());
        disk.u8(result.consumesAction() ? 1 : 0);
    }

    void touched(Entity creature, boolean hit) {
        int name = name(creature.getType());
        timed(hit ? HIT : USED_ON_CREATURE);
        disk.varint(name);
        disk.varint(creature.getId());
    }
}
