package mindcraftplus.trainer;

import com.mojang.blaze3d.platform.InputConstants;
import java.io.IOException;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientLifecycleEvents;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.keymapping.v1.KeyMappingHelper;
import net.fabricmc.fabric.api.event.client.player.ClientPlayerBlockBreakEvents;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.input.KeyEvent;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.Identifier;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.InteractionHand;
import net.minecraft.world.InteractionResult;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.level.storage.LevelResource;
import net.minecraft.world.phys.BlockHitResult;

/** The card with the task, the key that begins and ends a recording, the red dot, and the way from the game's events to the recording. */
public final class Trainer implements ClientModInitializer {
    private static final DateTimeFormatter WHEN = DateTimeFormatter.ofPattern("yyyy-MM-dd-HHmmss");
    private static final int SAVED_TICKS = 30 * 20; // how long the last word stays
    private static final long REST = 1_000_000_000; // nanoseconds after a begin or an end in which the key does nothing
    private static final String FOLDER = "trainer-recordings";
    private static final int CARD = 280, MARGIN = 8; // in units of the screen
    private static final int BACK = 0xD0101014, WHITE = 0xFFFFFFFF, GREY = 0xFFB8B8B8, RED = 0xFFFF3030, YELLOW = 0xFFFFD75F;

    private static KeyMapping record;
    private static MinecraftServer world; // of the task
    private static Task task;
    private static Session session;
    private static Session saving; // one that ended, until its file is finished
    private static boolean pressed, repeated, wasDown; // the key, since the last tick, and in it
    private static long changed = System.nanoTime() - REST; // when a recording began or ended
    private static String title = "", text = "", hint = ""; // of the card. No title: no card
    private static int cardTicks; // until it goes, 0 for not by itself

    @Override
    public void onInitializeClient() {
        KeyMapping.Category category = KeyMapping.Category.register(Identifier.fromNamespaceAndPath("mindcraft-trainer", "main"));
        record = KeyMappingHelper.registerKeyMapping(new KeyMapping("key.mindcraft-trainer.record", InputConstants.KEY_F8, category));
        ClientTickEvents.END_CLIENT_TICK.register(Trainer::tick);
        ClientLifecycleEvents.CLIENT_STOPPING.register(minecraft -> close());
        ClientPlayerBlockBreakEvents.AFTER.register((level, player, at, was) -> guarded(() -> session.broke(at, was)));
    }

    static KeyMapping recordKey() {
        return record;
    }

    private static void card(String newTitle, String newText, String newHint, int ticks) {
        title = newTitle;
        text = newText;
        hint = newHint;
        cardTicks = ticks;
    }

    // ---- begin and end ----

    private static void tick(Minecraft minecraft) {
        try {
            tryTick(minecraft);
        } catch (Throwable fault) {
            broken(fault);
        }
    }

    private static void tryTick(Minecraft minecraft) {
        MinecraftServer now = minecraft.level == null || minecraft.player == null ? null : minecraft.getSingleplayerServer();
        if (now != world) {
            end("the world was left");
            world = now;
            task = null;
            card("", "", "", 0);
            if (now != null) readTask(now);
        }
        // the game counts a press only while no screen is open, so none while something is typed
        boolean clicked = false;
        while (record.consumeClick()) clicked = true;
        // a key that is held clicks again and again, and only its first click is a finger's
        if (clicked && !wasDown && !repeated && System.nanoTime() - changed >= REST) {
            if (session != null) end("the key");
            else if (task != null && saving == null) begin(minecraft, now);
        }
        pressed = repeated = false;
        wasDown = record.isDown();
        if (saving != null && saving.done()) saved();
        if (cardTicks > 0 && --cardTicks == 0) card("", "", "", 0);
        if (session == null) return;
        if (now.isPublished()) {
            end("the world was opened to others");
            return;
        }
        session.pause(minecraft.isPaused());
        if (!minecraft.isPaused()) session.tick();
        if (session.failed() != null) broken(session.failed());
    }

    private static void readTask(MinecraftServer server) {
        try {
            task = Task.of(server.getWorldPath(LevelResource.ROOT));
        } catch (IOException wrong) {
            card("Trainer", "The task of this world cannot be read: " + wrong.getMessage(), "Nothing can be recorded here.", 0);
            return;
        }
        if (task == null) return;
        card(task.title(), task.text(), "Press " + keyName() + " to begin, and " + keyName() + " again when you are done. In between, a red dot shows that your mouse, "
            + "your keys and what you do in the game are recorded, never what you type. Hold " + minecraftKey(Minecraft.getInstance().options.keyPlayerList) + " to read this again.", 0);
    }

    private static String keyName() {
        return minecraftKey(record);
    }

    private static String minecraftKey(KeyMapping key) {
        return key.getTranslatedKeyMessage().getString();
    }

    private static void begin(Minecraft minecraft, MinecraftServer server) {
        if (server.isPublished()) {
            card("Not recording", "This world is open to others. Close it and open it again to record.", "", 0);
            return;
        }
        changed = System.nanoTime();
        try {
            session = new Session(minecraft.gameDirectory.toPath().toAbsolutePath().normalize().resolve(FOLDER), task.id() + "-" + LocalDateTime.now().format(WHEN), task);
        } catch (IOException problem) {
            card("Not recording", "The file could not be made: " + kind(problem), "", 0);
            return;
        }
        card("", "", "", 0);
    }

    private static void end(String why) {
        if (session == null) return;
        changed = System.nanoTime();
        saving = session;
        session = null; // first, so that nothing comes after the end
        card("Saving...", "", "", 0);
        saving.end(why);
    }

    /** The file is finished, or will never be. */
    private static void saved() {
        Session ended = saving;
        saving = null;
        if (ended.failed() != null) card("Not saved whole", "Something went wrong: " + ended.failed(), "What was written until then is in " + where(ended), 0);
        // in the next world its own card is on the screen by now
        else if (title.equals("Saving...")) card("Saved. Thank you!", String.format("%d minutes and %d seconds, %.1f MB, in", ended.seconds() / 60, ended.seconds() % 60, ended.size() / 1e6), where(ended), SAVED_TICKS);
    }

    /** Without the folders above, which can hold somebody's name. */
    private static String where(Session of) {
        return FOLDER + "/" + of.name();
    }

    private static void close() {
        try {
            end("the game was closed");
            if (saving != null) saving.await();
        } catch (Throwable fault) {
            broken(fault);
        }
    }

    /** What went wrong, by its kind alone: the words of a fault can hold a path or a name. */
    static String kind(Throwable fault) {
        return fault.getClass().getName();
    }

    private static void broken(Throwable fault) {
        broken(kind(fault));
    }

    /** Nothing may come out of here: it is where all faults end. */
    private static void broken(String why) {
        Session ended = session != null ? session : saving;
        session = null;
        saving = ended; // it is still being written, and a game that closes waits for that
        changed = System.nanoTime();
        try {
            if (ended != null) ended.end("fault " + why);
        } catch (Throwable again) {
            // it could not even be ended. What was written until now is in the file
        }
        title = "The recording stopped";
        text = "Something went wrong: " + why;
        hint = ended == null ? "" : "What was recorded until then is in " + where(ended);
        cardTicks = 0;
    }

    /** A fault here must never take the game down with it. */
    private static void guarded(Runnable work) {
        if (session == null) return;
        try {
            work.run();
        } catch (Throwable fault) {
            broken(fault);
        }
    }

    // ---- what the mixins tell ----

    public static void move(double x, double y) {
        if (session != null) guarded(() -> session.move(x, y));
    }

    public static void moved() {
        if (session != null) guarded(() -> session.moved());
    }

    public static void button(int button, int action) {
        if (session != null) guarded(() -> session.button(button, action));
    }

    public static void scroll(double x, double y) {
        if (session != null) guarded(() -> session.scroll(x, y));
    }

    public static void key(int action, KeyEvent event) {
        try {
            InputConstants.Key key = InputConstants.getKey(event);
            if (key.equals(KeyMappingHelper.getBoundKeyOf(record))) {
                if (action == 1) pressed = true;
                else if (action == 2 && !pressed) repeated = true;
            }
            if (session != null) session.key(action, key);
        } catch (Throwable fault) {
            broken(fault);
        }
    }

    public static void taken() {
        if (session != null) guarded(() -> session.taken());
    }

    public static void turns() {
        if (session != null) guarded(() -> session.turns());
    }

    public static void turned() {
        if (session != null) guarded(() -> session.turned());
    }

    public static void usedOn(InteractionHand hand, BlockHitResult hit, InteractionResult result) {
        if (session != null) guarded(() -> session.usedOn(hand, hit, result));
    }

    public static void used(InteractionHand hand, InteractionResult result) {
        if (session != null) guarded(() -> session.used(hand, result));
    }

    public static void touched(Entity creature, boolean hit) {
        if (session != null) guarded(() -> session.touched(creature, hit));
    }

    // ---- what is shown ----

    public static void draw(GuiGraphicsExtractor graphics) {
        try {
            tryDraw(graphics);
        } catch (Throwable fault) {
            // when it is the card that cannot be drawn, there is no way left to say so
            boolean card = session == null;
            broken(fault);
            if (card) title = "";
        }
    }

    private static void tryDraw(GuiGraphicsExtractor graphics) {
        Minecraft minecraft = Minecraft.getInstance();
        if (session != null) {
            String time = String.format("%d:%02d", session.seconds() / 60, session.seconds() % 60);
            int right = graphics.guiWidth() - 4, width = minecraft.font.width(time);
            graphics.nextStratum();
            graphics.fill(right - width - 18, 3, right, 17, BACK);
            graphics.fill(right - width - 13, 7, right - width - 9, 13, RED); // a round dot
            graphics.fill(right - width - 14, 8, right - width - 8, 12, RED);
            graphics.text(minecraft.font, time, right - width - 3, 6, WHITE);
            if (task != null && minecraft.screen == null && minecraft.options.keyPlayerList.isDown()) panel(graphics, minecraft, task.title(), task.text(), keyName() + " ends the recording.");
        } else if (!title.isEmpty() && minecraft.screen == null) {
            panel(graphics, minecraft, title, text, hint);
        }
    }

    private static void panel(GuiGraphicsExtractor graphics, Minecraft minecraft, String head, String body, String foot) {
        int width = Math.min(CARD, graphics.guiWidth() - 4 * MARGIN), left = (graphics.guiWidth() - width) / 2, top = 24;
        Component words = Component.literal(body), last = Component.literal(foot);
        int bodyHigh = minecraft.font.wordWrapHeight(words, width - 2 * MARGIN), footHigh = minecraft.font.wordWrapHeight(last, width - 2 * MARGIN);
        graphics.nextStratum();
        graphics.fill(left, top, left + width, top + 4 * MARGIN + 9 + bodyHigh + footHigh, BACK);
        graphics.text(minecraft.font, head, left + MARGIN, top + MARGIN, YELLOW);
        graphics.textWithWordWrap(minecraft.font, words, left + MARGIN, top + 2 * MARGIN + 9, width - 2 * MARGIN, WHITE);
        graphics.textWithWordWrap(minecraft.font, last, left + MARGIN, top + 3 * MARGIN + 9 + bodyHigh, width - 2 * MARGIN, GREY);
    }
}
