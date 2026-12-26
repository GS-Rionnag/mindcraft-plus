package mindcraftplus.client.screen;

import com.google.gson.JsonObject;
import com.mojang.blaze3d.platform.Window;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import java.util.function.BiConsumer;
import mindcraftplus.client.input.InputOut;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.gui.screens.inventory.AbstractContainerScreen;
import net.minecraft.client.gui.screens.inventory.AbstractRecipeBookScreen;
import net.minecraft.client.gui.screens.inventory.InventoryScreen;
import net.minecraft.world.entity.player.Inventory;
import net.minecraft.world.inventory.AbstractContainerMenu;
import net.minecraft.world.inventory.AbstractCraftingMenu;
import net.minecraft.world.inventory.MerchantMenu;
import net.minecraft.world.inventory.Slot;
import net.minecraft.world.item.ItemStack;

/**
 * The inventory screens the bot works in: which one is its own, and the cursor and mouse buttons in it. A screen is the
 * bot's only when it opens just after the bot asked for one. MindcraftClient runs this only while the bot has control.
 */
public final class Screens {
    /** The index that stands for the place beside the window, where a click throws away what is on the cursor. */
    public static final int OUTSIDE = -999;
    private static final int OPEN_TICKS = 60; // a server far away takes a while to answer
    private static final int LEFT = 0;
    private static final int RIGHT = 1;
    private static final int MAX_TIMES = 64;
    // the game takes two left clicks on a slot within 250 ms as one that gathers every stack of the kind
    private static final long DOUBLE_CLICK = 290_000_000L;
    private static final long MILLISECOND = 1_000_000L;
    private static final int WIDTH = 176; // of the window of every menu the bot uses
    private static final int MAX_MOVES = 5;
    private static final int PLAYER_SLOTS = 36;

    // the list of a trader: its rows, and the bar beside it that moves it when there are more
    private static final int ROWS = 7;
    private static final int ROW_LEFT = 5;
    private static final int ROW_WIDTH = 88;
    private static final int ROW_HEIGHT = 20;
    private static final int LIST_TOP = 18;
    private static final int BAR_LEFT = 94;
    private static final int BAR_WIDTH = 6;
    private static final double KNOB = 27;
    private static final double BAR_WAY = 139 - KNOB; // that the knob can go
    private static final int NO_SLOT = -2000; // and below it, for what is clicked last

    private enum Phase { MOVE, SETTLE, DOWN, BETWEEN, DRAG, DONE }

    private record Point(double x, double y) {}

    private final class Click {
        final int id;
        final int index;
        final int button;
        final boolean shift;
        final int offer; // the row of a trader's list to click, or -1 for a slot
        int left; // clicks to make
        Phase phase = Phase.MOVE;
        boolean uncovered; // the recipe book was in front of the slots, and is closed
        CursorPath path;
        double offX;
        double offY;
        long began;
        long until;
        int moves;
        boolean dragged; // the cursor is where the bar has to go, and the screen has yet to see it

        Click(int id, int index, int button, boolean shift, int times, int offer) {
            this.id = id;
            this.offer = offer;
            this.index = index;
            this.button = button;
            this.shift = shift;
            this.left = times;
        }
    }

    private final Random random = new Random();
    private final BiConsumer<Integer, JsonObject> reply;
    private AbstractContainerScreen<?> own;
    private Screen before; // what was open a tick ago
    private int opening = -1; // the request that waits for a screen, or -1
    private boolean opening_inventory;
    private int ticks_left;
    private Click click;
    private boolean down;
    private int scrolled; // rows of a trader's list above the first that shows
    private int last_index;
    private int last_button;
    private long last_press;

    /** @param reply gives the answer to a request, by its id, when it is there */
    public Screens(BiConsumer<Integer, JsonObject> reply) {
        this.reply = reply;
    }

    /** Whether the open screen is the bot's own. */
    public boolean owns(Minecraft minecraft) {
        return own != null && minecraft.screen == own;
    }

    /** Looks once a tick at what is open. @return whether a screen the bot asked for has just opened */
    public boolean opened(Minecraft minecraft) {
        Screen now = minecraft.screen;
        if (own != null && now != own) {
            own = null;
            endClick("The screen was closed.");
        }
        boolean opened = false;
        if (opening >= 0) {
            if (now != before && now instanceof AbstractContainerScreen<?> screen && now instanceof InventoryScreen == opening_inventory) {
                own = screen;
                last_press = 0;
                scrolled = 0;
                answerOpening(read());
                opened = true;
            } else if (--ticks_left <= 0) {
                answerOpening(error("No screen opened."));
            }
        }
        before = now;
        return opened;
    }

    /**
     * Whether the click that is to open a container was made: the button went down in the tick before. The game clicks again
     * every 4 ticks while it is down, and on a slow server a second screen would take the place of the first.
     */
    public boolean clickedToOpen(Minecraft minecraft) {
        return opening >= 0 && !opening_inventory && minecraft.options.keyUse.isDown();
    }

    // ---- requests ----

    /** The bot's screen as {screen: {...}}, or {screen: null}. */
    public JsonObject read() {
        JsonObject answer = new JsonObject();
        answer.add("screen", owns(Minecraft.getInstance()) ? ScreenReader.read(own) : null);
        return answer;
    }

    /** Waits for the next screen to open, and presses the inventory key if it is to be the player's own. */
    public JsonObject open(Minecraft minecraft, int id, boolean inventory) {
        if (minecraft.screen != null) return error("A screen is open already.");
        if (opening >= 0) return error("A screen is being opened already.");
        if (minecraft.options.touchscreen().get()) return error("Touchscreen mode is on in the game's options. Screens cannot be used with it.");
        // letting go of the button would click a second time, and the server would open the screen anew
        if (!inventory && minecraft.options.toggleUse().get()) {
            return error("Use Item/Place Block is set to Toggle in the game's options. Chests, crafting tables and furnaces cannot be opened with it. The owner has to set it to Hold.");
        }
        if (inventory && !InputOut.isBound(minecraft.options.keyInventory)) return error("The game has no key set for the inventory.");
        opening = id;
        opening_inventory = inventory;
        ticks_left = OPEN_TICKS;
        before = null;
        if (inventory) {
            InputOut.press(minecraft.options.keyInventory);
            InputOut.release(minecraft.options.keyInventory);
        }
        return null;
    }

    public JsonObject click(Minecraft minecraft, int id, int index, String button, boolean shift, int times) {
        if (!owns(minecraft)) return error("No screen of yours is open.");
        if (click != null) return error("The last click is not finished.");
        if (index != OUTSIDE && (index < 0 || index >= own.getMenu().slots.size())) return error("There is no slot " + index + ".");
        if (times < 1 || times > MAX_TIMES) return error("That is no number of clicks.");
        int which = switch (button) {
            case "left" -> LEFT;
            case "right" -> RIGHT;
            default -> throw new IllegalArgumentException("no button " + button);
        };
        click = new Click(id, index, which, shift, times, -1);
        return null;
    }

    /** Clicks a row of a trader's list, which has the game put the price into its slots. Moves the bar first if need be. */
    public JsonObject clickOffer(Minecraft minecraft, int id, int offer) {
        if (!owns(minecraft)) return error("No screen of yours is open.");
        if (click != null) return error("The last click is not finished.");
        if (!(own.getMenu() instanceof MerchantMenu trader) || offer < 0 || offer >= trader.getOffers().size()) return error("There is no offer " + offer + ".");
        click = new Click(id, NO_SLOT - offer, LEFT, false, 1, offer);
        return null;
    }

    /** Closes the bot's screen, when that drops nothing. */
    public JsonObject close(Minecraft minecraft) {
        if (!owns(minecraft)) return new JsonObject();
        if (click != null) return error("The last click is not finished.");
        return shut(minecraft) ? new JsonObject() : error("Closing the screen now would drop items: there is no room for what is on the cursor or in the crafting grid.");
    }

    /**
     * The bot loses control: its screen is closed at once, and nothing is dropped.
     * @return false when the screen had to stay open for that
     */
    public boolean leave(Minecraft minecraft) {
        if (down) button(click == null ? last_button : click.button, false, click != null && click.shift);
        boolean shut = !owns(minecraft) || minecraft.player == null || shut(minecraft);
        own = null;
        return shut;
    }

    /** Ends what Node waits for. After leave, and after Node was told why. */
    public void forget(String why) {
        endClick(why);
        answerOpening(error(why));
    }

    private void endClick(String why) {
        if (click == null) return;
        int id = click.id;
        if (down) button(click.button, false, click.shift); // the screen went away with the button down
        click = null;
        reply.accept(id, error(why));
    }

    private void answerOpening(JsonObject answer) {
        if (opening < 0) return;
        int id = opening;
        opening = -1;
        reply.accept(id, answer);
    }

    private static JsonObject error(String message) {
        JsonObject answer = new JsonObject();
        answer.addProperty("error", message);
        return answer;
    }

    // ---- the cursor ----

    /** Once a tick. A finished click is answered here, when the game has had time to take it in. */
    public void tick() {
        if (click == null || click.phase != Phase.DONE) return;
        int id = click.id;
        click = null;
        reply.accept(id, read());
    }

    /** Once a frame, while the bot's screen is open. */
    public void frame(Minecraft minecraft) {
        if (click == null || !owns(minecraft)) return;
        long now = System.nanoTime();
        switch (click.phase) {
            case MOVE -> move(minecraft, now);
            case SETTLE -> {
                if (!onTarget(minecraft)) {
                    // the window changed size, or something else moved the cursor
                    click.path = null;
                    click.phase = Phase.MOVE;
                    if (++click.moves > MAX_MOVES) endClick("The cursor does not get to " + (click.offer >= 0 ? "offer " + click.offer : "slot " + click.index) + ".");
                } else if (toScroll()) {
                    button(LEFT, true, false);
                    click.path = null;
                    click.phase = Phase.DRAG;
                } else if (click.button != last_button || click.index != last_index || click.button == RIGHT || now - last_press > DOUBLE_CLICK) {
                    if (click.shift) InputOut.leftShift(true);
                    button(click.button, true, click.shift);
                    last_index = click.index;
                    last_button = click.button;
                    last_press = now;
                    click.until = now + (30 + random.nextInt(35)) * MILLISECOND;
                    click.phase = Phase.DOWN;
                }
            }
            case DOWN -> {
                if (now < click.until) return;
                button(last_button, false, click.shift);
                if (click.shift) InputOut.leftShift(false);
                if (--click.left > 0) {
                    click.until = now + (25 + random.nextInt(30)) * MILLISECOND;
                    click.phase = Phase.BETWEEN;
                } else {
                    click.phase = Phase.DONE;
                }
            }
            case DRAG -> drag(minecraft, now);
            case BETWEEN -> {
                if (now >= click.until) click.phase = Phase.SETTLE;
            }
            case DONE -> { }
        }
    }

    private void move(Minecraft minecraft, long now) {
        Window window = minecraft.getWindow();
        // the game works out where the cursor is by dividing by the size of the window, which is 0 while it is minimized
        if (window.getScreenWidth() == 0 || window.getScreenHeight() == 0) {
            endClick("The game's window is minimized, and screens can only be used while it is open. It may be behind other windows.");
            return;
        }
        if (click.path == null && click.index != OUTSIDE && onTarget(minecraft)) {
            click.phase = Phase.SETTLE;
            return;
        }
        Point target = target(minecraft);
        if (target == null && !click.uncovered && own instanceof AbstractRecipeBookScreen<?>) {
            // in a narrow window an open recipe book is in front of every slot. Clicks do not reach its button then, and
            // Escape closes only the book
            click.uncovered = true;
            InputOut.tapEscape();
            return;
        }
        if (target == null) {
            endClick("The slots are covered by something.");
            return;
        }
        double perX = (double) window.getScreenWidth() / window.getGuiScaledWidth();
        double perY = (double) window.getScreenHeight() / window.getGuiScaledHeight();
        if (click.path == null) {
            click.offX = Math.clamp(random.nextGaussian() * 2.2, -5, 5);
            click.offY = Math.clamp(random.nextGaussian() * 2.2, -5, 5);
            if (toScroll()) click.offX /= 4; // the bar is narrow
            double x = minecraft.mouseHandler.xpos();
            double y = minecraft.mouseHandler.ypos();
            click.path = new CursorPath(x, y, Math.hypot(x / perX - target.x, y / perY - target.y), random);
            click.began = now;
        }
        double time = (now - click.began) / 1e9;
        double[] at = click.path.at(time, (target.x + click.offX) * perX, (target.y + click.offY) * perY);
        InputOut.cursorTo(at[0], at[1]);
        if (time >= click.path.seconds()) click.phase = Phase.SETTLE; // from the next frame, when the screen has seen the cursor
    }

    // ---- the list of a trader ----

    private int offers() {
        return own.getMenu() instanceof MerchantMenu trader ? trader.getOffers().size() : 0;
    }

    /** Whether the row to click is out of sight, so that the bar has to be moved first. */
    private boolean toScroll() {
        return click.offer >= 0 && offers() > ROWS && (click.offer < scrolled || click.offer >= scrolled + ROWS);
    }

    /** How far down the middle of the bar's knob is when so many rows are above the list, from the corner of the window. */
    private double knob(int rows) {
        return LIST_TOP + KNOB / 2 + BAR_WAY * rows / (offers() - ROWS);
    }

    /** Pulls the bar, with the button down, to where the row shows. */
    private void drag(Minecraft minecraft, long now) {
        Window window = minecraft.getWindow();
        Point corner = corner(minecraft);
        if (corner == null || window.getScreenWidth() == 0) {
            button(LEFT, false, false);
            endClick("The slots are covered by something.");
            return;
        }
        int rows = Math.clamp(click.offer - ROWS / 2, 0, offers() - ROWS);
        double perX = (double) window.getScreenWidth() / window.getGuiScaledWidth();
        double perY = (double) window.getScreenHeight() / window.getGuiScaledHeight();
        double x = (corner.x + BAR_LEFT + BAR_WIDTH / 2.0) * perX;
        double y = (corner.y + knob(rows)) * perY;
        if (click.path == null) {
            click.path = new CursorPath(minecraft.mouseHandler.xpos(), minecraft.mouseHandler.ypos(), Math.abs(minecraft.mouseHandler.ypos() - y) / perY, random);
            click.began = now;
        }
        double time = (now - click.began) / 1e9;
        double[] at = click.path.at(time, x, y);
        InputOut.cursorTo(at[0], at[1]);
        if (time < click.path.seconds()) return;
        // the screen takes the last move in with the next frame, however long that takes. Let go before that, the list stayed where
        // it was, and every click after it went to another row
        if (!click.dragged) {
            click.dragged = true;
            return;
        }
        button(LEFT, false, false);
        scrolled = rows;
        click.dragged = false;
        click.path = null;
        click.phase = Phase.MOVE;
    }

    /** Whether the cursor is on the row, or on the knob of the bar while the row is out of sight. */
    private boolean onOffer(Minecraft minecraft) {
        Point corner = corner(minecraft);
        if (corner == null) return false;
        double x = minecraft.mouseHandler.getScaledXPos(minecraft.getWindow()) - corner.x;
        double y = minecraft.mouseHandler.getScaledYPos(minecraft.getWindow()) - corner.y;
        if (toScroll()) return x >= BAR_LEFT && x < BAR_LEFT + BAR_WIDTH && Math.abs(y - knob(scrolled)) < KNOB / 2;
        double top = LIST_TOP + ROW_HEIGHT * (click.offer - scrolled);
        return x >= ROW_LEFT && x < ROW_LEFT + ROW_WIDTH && y >= top && y < top + ROW_HEIGHT;
    }

    private void button(int button, boolean press, boolean shift) {
        down = press;
        InputOut.button(button, press, shift);
    }

    /** Whether the cursor is over what is to be clicked. */
    private boolean onTarget(Minecraft minecraft) {
        if (click.offer >= 0) return onOffer(minecraft);
        Slot slot = under(minecraft);
        return click.index == OUTSIDE ? slot == null && corner(minecraft) != null : slot != null && slot.index == click.index;
    }

    private Slot under(Minecraft minecraft) {
        Window window = minecraft.getWindow();
        return InputOut.slotAt(own, minecraft.mouseHandler.getScaledXPos(window), minecraft.mouseHandler.getScaledYPos(window));
    }

    /** The middle of what the cursor goes to, in the units of the screen, or null when there is no way to it. */
    private Point target(Minecraft minecraft) {
        Point corner = corner(minecraft);
        if (corner == null) return null;
        if (click.offer >= 0) {
            return toScroll() ? new Point(corner.x + BAR_LEFT + BAR_WIDTH / 2.0, corner.y + knob(scrolled))
                : new Point(corner.x + ROW_LEFT + ROW_WIDTH / 2.0, corner.y + LIST_TOP + ROW_HEIGHT * (click.offer - scrolled + 0.5));
        }
        if (click.index != OUTSIDE) {
            Slot slot = own.getMenu().slots.get(click.index);
            return new Point(corner.x + slot.x + 8, corner.y + slot.y + 8);
        }
        double edge = corner.x + WIDTH;
        return new Point(edge + Math.min(40, (minecraft.getWindow().getGuiScaledWidth() - edge) / 2), corner.y + 50);
    }

    /**
     * Where the window of the screen begins, in its units. The game keeps that to itself, but tells which slot is under a
     * point, and the edge of a slot gives it away. Null when no slot can be reached, as under a recipe book in a small window.
     */
    private Point corner(Minecraft minecraft) {
        int width = minecraft.getWindow().getGuiScaledWidth();
        int height = minecraft.getWindow().getGuiScaledHeight();
        for (int y = 4; y < height; y += 8) {
            for (int x = 4; x < width; x += 8) {
                Slot slot = InputOut.slotAt(own, x, y);
                if (slot == null) continue;
                int left = x;
                int top = y;
                while (InputOut.slotAt(own, left - 1, y) == slot) left--;
                while (InputOut.slotAt(own, x, top - 1) == slot) top--;
                return new Point(left - slot.x + 1, top - slot.y + 1); // a slot begins one before what is drawn of it
            }
        }
        return null;
    }

    // ---- closing without a loss ----

    /** Whether nothing would drop if the open screen, whoever's it is, were closed. */
    public static boolean closesSafely(Minecraft minecraft) {
        return !(minecraft.screen instanceof AbstractContainerScreen<?> screen) || returns(minecraft, screen.getMenu());
    }

    /**
     * When a screen closes, the server puts what is on the cursor, in the crafting grid and in the slots for the price of a trade into the inventory, and drops
     * what finds no room. That is seen to first, all within one tick. False when nothing has room: then it stays open.
     */
    private boolean shut(Minecraft minecraft) {
        AbstractContainerMenu menu = own.getMenu();
        for (int i = 0; i < 12 && !returns(minecraft, menu); i++) {
            if (!putDown(minecraft, menu)) return false;
        }
        if (!returns(minecraft, menu)) return false;
        // with a recipe book in front the first Escape closes only that
        for (int i = 0; i < 3 && minecraft.screen == own; i++) InputOut.tapEscape();
        return minecraft.screen != own;
    }

    /** Whether the inventory has room for all that comes back to it when the screen closes. */
    private static boolean returns(Minecraft minecraft, AbstractContainerMenu menu) {
        List<ItemStack> back = new ArrayList<>();
        if (!menu.getCarried().isEmpty()) back.add(menu.getCarried());
        if (givesBack(menu)) {
            int result = menu instanceof MerchantMenu ? 2 : 0;
            for (Slot slot : menu.slots) {
                if (slot.index != result && !(slot.container instanceof Inventory) && slot.hasItem()) back.add(slot.getItem());
            }
        }
        Inventory inventory = minecraft.player.getInventory();
        ItemStack[] stacks = new ItemStack[PLAYER_SLOTS];
        int[] counts = new int[PLAYER_SLOTS];
        for (int i = 0; i < PLAYER_SLOTS; i++) {
            stacks[i] = inventory.getItem(i);
            counts[i] = stacks[i].getCount();
        }
        for (ItemStack stack : back) {
            int left = stack.getCount();
            for (int i = 0; i < PLAYER_SLOTS && left > 0; i++) {
                if (counts[i] == 0 || !ItemStack.isSameItemSameComponents(stacks[i], stack)) continue;
                int more = Math.min(left, stack.getMaxStackSize() - counts[i]);
                if (more <= 0) continue;
                counts[i] += more;
                left -= more;
            }
            for (int i = 0; i < PLAYER_SLOTS && left > 0; i++) {
                if (counts[i] != 0) continue;
                stacks[i] = stack;
                counts[i] = left;
                left = 0;
            }
            if (left > 0) return false;
        }
        return true;
    }

    private static boolean givesBack(AbstractContainerMenu menu) {
        return menu instanceof AbstractCraftingMenu || menu instanceof MerchantMenu;
    }

    /** Clicks what is on the cursor into a slot that takes some of it. False when it is empty or there is no such slot. */
    private boolean putDown(Minecraft minecraft, AbstractContainerMenu menu) {
        ItemStack carried = menu.getCarried();
        Point corner = corner(minecraft);
        Window window = minecraft.getWindow();
        if (carried.isEmpty() || corner == null || window.getScreenWidth() == 0) return false;
        Slot best = null;
        for (Slot slot : menu.slots) {
            if (!slot.isActive() || !slot.mayPlace(carried) || givesBack(menu) && !(slot.container instanceof Inventory)) continue;
            int room = slot.getMaxStackSize(carried) - slot.getItem().getCount();
            if (room <= 0 || slot.hasItem() && !ItemStack.isSameItemSameComponents(slot.getItem(), carried)) continue;
            // one that takes all of it, and not the one clicked last, which could count as a double click
            if (best == null || room >= carried.getCount() && slot.index != last_index) best = slot;
        }
        if (best == null) return false;
        InputOut.cursorTo((corner.x + best.x + 8) * window.getScreenWidth() / window.getGuiScaledWidth(),
            (corner.y + best.y + 8) * window.getScreenHeight() / window.getGuiScaledHeight());
        boolean quick = best.index == last_index && last_button == LEFT && System.nanoTime() - last_press < DOUBLE_CLICK;
        int had = carried.getCount();
        for (int i = quick ? had : 1; i > 0; i--) {
            button(quick ? RIGHT : LEFT, true, false);
            button(quick ? RIGHT : LEFT, false, false);
        }
        last_index = best.index;
        last_button = quick ? RIGHT : LEFT;
        last_press = System.nanoTime();
        return menu.getCarried().getCount() < had;
    }
}
