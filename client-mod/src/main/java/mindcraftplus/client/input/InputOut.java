package mindcraftplus.client.input;

import com.mojang.blaze3d.platform.InputConstants;
import mindcraftplus.client.input.mixin.ContainerScreenInvoker;
import mindcraftplus.client.input.mixin.KeyboardHandlerInvoker;
import mindcraftplus.client.input.mixin.MouseHandlerInvoker;
import net.fabricmc.fabric.api.client.keymapping.v1.KeyMappingHelper;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screens.inventory.AbstractContainerScreen;
import net.minecraft.client.input.KeyEvent;
import net.minecraft.client.input.MouseButtonInfo;
import net.minecraft.world.inventory.Slot;

/**
 * The only code in the mod that acts on the game. It hands key, button and mouse-move events to the same handlers the
 * window's own events go to, and everything after that is the game's normal input handling. The input-only check
 * (buildSrc) fails the build if anything outside this package reaches those handlers, or anything at all acts in
 * another way.
 */
public final class InputOut {
    private static final int RELEASE = 0;
    private static final int PRESS = 1;
    private static final int KEY_ESCAPE = 256;
    private static final int KEY_LEFT_SHIFT = 340;
    private static final int MOD_SHIFT = 1;

    private static boolean emitting;

    private InputOut() {}

    /** Whether the event being handled now is the bot's. One that arrives while this is false is physical. */
    public static boolean emitting() {
        return emitting;
    }

    public static boolean isBound(KeyMapping mapping) {
        return !mapping.isUnbound();
    }

    public static void press(KeyMapping mapping) {
        send(KeyMappingHelper.getBoundKeyOf(mapping), PRESS);
    }

    public static void release(KeyMapping mapping) {
        send(KeyMappingHelper.getBoundKeyOf(mapping), RELEASE);
    }

    public static void tapEscape() {
        key(new KeyEvent(KEY_ESCAPE, 0, 0), PRESS);
        key(new KeyEvent(KEY_ESCAPE, 0, 0), RELEASE);
    }

    /** Moves the mouse by whole pixels, as a mouse does. */
    public static void moveMouse(int dx, int dy) {
        Minecraft minecraft = Minecraft.getInstance();
        double x = minecraft.mouseHandler.xpos() + dx;
        double y = minecraft.mouseHandler.ypos() + dy;
        emit(() -> ((MouseHandlerInvoker) minecraft.mouseHandler).mindcraft$onMove(minecraft.getWindow().handle(), x, y));
    }

    /** The bot's moves leave the game's idea of the cursor away from the real one: the next real move only sets it. */
    public static void forgetCursor() {
        Minecraft.getInstance().mouseHandler.setIgnoreFirstMove();
    }

    // ---- in a screen ----

    /** Moves the cursor to a place in the window, in its own units. */
    public static void cursorTo(double x, double y) {
        Minecraft minecraft = Minecraft.getInstance();
        emit(() -> ((MouseHandlerInvoker) minecraft.mouseHandler).mindcraft$onMove(minecraft.getWindow().handle(), x, y));
    }

    /** Presses or lets go of a mouse button: 0 is left, 1 is right. */
    public static void button(int button, boolean press, boolean shift) {
        Minecraft minecraft = Minecraft.getInstance();
        emit(() -> ((MouseHandlerInvoker) minecraft.mouseHandler).mindcraft$onButton(
            minecraft.getWindow().handle(), new MouseButtonInfo(button, shift ? MOD_SHIFT : 0), press ? PRESS : RELEASE));
    }

    public static void leftShift(boolean press) {
        key(new KeyEvent(KEY_LEFT_SHIFT, 0, press ? MOD_SHIFT : 0), press ? PRESS : RELEASE);
    }

    /** The slot under a point of a screen, in the screen's units, or null. It only reads, but opens a handler to do so. */
    public static Slot slotAt(AbstractContainerScreen<?> screen, double x, double y) {
        return ((ContainerScreenInvoker) screen).mindcraft$slotAt(x, y);
    }

    private static void send(InputConstants.Key key, int action) {
        switch (key.getType()) {
            case KEYSYM -> key(new KeyEvent(key.getValue(), 0, 0), action);
            case SCANCODE -> key(new KeyEvent(InputConstants.UNKNOWN.getValue(), key.getValue(), 0), action);
            case MOUSE -> {
                Minecraft minecraft = Minecraft.getInstance();
                emit(() -> ((MouseHandlerInvoker) minecraft.mouseHandler)
                    .mindcraft$onButton(minecraft.getWindow().handle(), new MouseButtonInfo(key.getValue(), 0), action));
            }
        }
    }

    private static void key(KeyEvent event, int action) {
        Minecraft minecraft = Minecraft.getInstance();
        emit(() -> ((KeyboardHandlerInvoker) minecraft.keyboardHandler)
            .mindcraft$keyPress(minecraft.getWindow().handle(), action, event));
    }

    private static void emit(Runnable event) {
        boolean before = emitting;
        emitting = true;
        try {
            event.run();
        } finally {
            emitting = before;
        }
    }
}
