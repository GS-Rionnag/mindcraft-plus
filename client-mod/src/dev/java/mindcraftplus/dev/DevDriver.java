package mindcraftplus.dev;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.PrintWriter;
import java.net.InetAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import mindcraftplus.client.MindcraftClient;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.minecraft.client.Minecraft;
import net.minecraft.client.Screenshot;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.network.protocol.Packet;
import net.minecraft.network.protocol.game.ServerboundChatCommandPacket;
import net.minecraft.network.protocol.game.ServerboundChatCommandSignedPacket;
import net.minecraft.network.protocol.game.ServerboundChatPacket;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.Difficulty;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.phys.EntityHitResult;
import net.minecraft.world.level.GameType;
import net.minecraft.world.level.LevelSettings;
import net.minecraft.world.level.WorldDataConfiguration;
import net.minecraft.world.level.levelgen.WorldOptions;
import net.minecraft.world.level.levelgen.presets.WorldPresets;
import org.lwjgl.glfw.GLFW;

/**
 * Sets up a throwaway world and plays the owner, for tests/client. It takes JSON lines from the test script. Input
 * is given to the callbacks the window itself calls, inside this game only: nothing is sent to the operating system.
 */
public final class DevDriver implements ClientModInitializer {
    /** What the owner's side said to the server: chat and commands, as text. */
    private static final List<String> said = new CopyOnWriteArrayList<>();

    /** Focus changes the test did not ask for: someone used the window, which can fail a test. */
    private static final List<String> outside_focus = new CopyOnWriteArrayList<>();
    private static boolean asked_focus;

    public static void focusChanged(boolean focused) {
        if (!asked_focus) outside_focus.add((focused ? "gained " : "lost ") + java.time.LocalTime.now());
    }

    /** What the game did in each tick, while asked to write it down: the player, the keys, and the creatures around. */
    private static JsonArray record;
    private static String film; // the beginning of the names of the pictures, one a tick, or null
    private static int pictures;

    private static void writeDown(Minecraft minecraft) {
        if (minecraft.player == null || minecraft.isPaused()) return;
        if (record != null) {
            JsonObject row = new JsonObject();
            row.addProperty("x", minecraft.player.getX());
            row.addProperty("y", minecraft.player.getY());
            row.addProperty("z", minecraft.player.getZ());
            row.addProperty("eye", minecraft.player.getEyeY());
            row.addProperty("yaw", minecraft.player.getYRot());
            row.addProperty("pitch", minecraft.player.getXRot());
            row.addProperty("sprinting", minecraft.player.isSprinting());
            row.addProperty("health", minecraft.player.getHealth());
            row.addProperty("charge", minecraft.player.getAttackStrengthScale(0));
            row.addProperty("swing", minecraft.player.swinging);
            row.addProperty("bot", MindcraftClient.botHasControl());
            if (minecraft.hitResult instanceof EntityHitResult hit) row.addProperty("on", hit.getEntity().getId());
            hands(row);
            var options = minecraft.options;
            StringBuilder keys = new StringBuilder();
            if (options.keyUp.isDown()) keys.append('W');
            if (options.keyLeft.isDown()) keys.append('A');
            if (options.keyDown.isDown()) keys.append('S');
            if (options.keyRight.isDown()) keys.append('D');
            if (options.keyJump.isDown()) keys.append('J');
            if (options.keySprint.isDown()) keys.append('R');
            if (options.keyAttack.isDown()) keys.append('L');
            if (options.keyUse.isDown()) keys.append('U');
            row.addProperty("keys", keys.toString());
            JsonArray mobs = new JsonArray();
            for (var entity : minecraft.level.entitiesForRendering()) {
                if (entity == minecraft.player || !(entity instanceof LivingEntity mob) || mob.distanceTo(minecraft.player) > 40) continue;
                JsonObject about = new JsonObject();
                about.addProperty("id", mob.getId());
                about.addProperty("type", mob.getType().toShortString());
                about.addProperty("x", mob.getX());
                about.addProperty("y", mob.getY());
                about.addProperty("z", mob.getZ());
                about.addProperty("height", mob.getBbHeight());
                about.addProperty("health", mob.getHealth());
                mobs.add(about);
            }
            row.add("mobs", mobs);
            record.add(row);
        }
        if (film != null) Screenshot.grab(minecraft.gameDirectory, film + String.format("%05d.png", pictures++), minecraft.getMainRenderTarget(), 1, done -> { });
    }

    public static void sent(Packet<?> packet) {
        switch (packet) {
            case ServerboundChatPacket chat -> said.add(chat.message());
            case ServerboundChatCommandPacket command -> said.add("/" + command.command());
            case ServerboundChatCommandSignedPacket command -> said.add("/" + command.command());
            default -> { }
        }
    }

    @Override
    public void onInitializeClient() {
        String port = System.getenv("MINDCRAFT_DEV_PORT");
        if (port == null) return;
        ClientTickEvents.END_CLIENT_TICK.register(DevDriver::writeDown);
        Thread thread = new Thread(() -> serve(Integer.parseInt(port)), "mindcraft-dev");
        thread.setDaemon(true);
        thread.start();
    }

    private static void serve(int port) {
        Minecraft minecraft = Minecraft.getInstance();
        try (Socket socket = new Socket(InetAddress.getLoopbackAddress(), port)) {
            BufferedReader in = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));
            PrintWriter out = new PrintWriter(socket.getOutputStream(), true, StandardCharsets.UTF_8);
            for (String line = in.readLine(); line != null; line = in.readLine()) {
                JsonObject request = JsonParser.parseString(line).getAsJsonObject();
                JsonObject answer = new JsonObject();
                try {
                    answer = minecraft.submit(() -> handle(minecraft, request)).join();
                } catch (RuntimeException failed) {
                    answer.addProperty("error", failed.toString());
                }
                answer.add("id", request.get("id"));
                out.println(answer);
            }
        } catch (IOException gone) {
            // the test script ended
        }
        minecraft.execute(minecraft::stop);
    }

    private static JsonObject handle(Minecraft minecraft, JsonObject request) {
        long window = minecraft.getWindow().handle();
        JsonObject answer = new JsonObject();
        switch (request.get("op").getAsString()) {
            case "status" -> status(minecraft, answer);
            case "world" -> minecraft.createWorldOpenFlows().createFreshLevel(request.get("name").getAsString(),
                new LevelSettings("test", GameType.SURVIVAL,
                    new LevelSettings.DifficultySettings(Difficulty.PEACEFUL, false, false), true, WorldDataConfiguration.DEFAULT),
                new WorldOptions(request.has("seed") ? request.get("seed").getAsLong() : 1, false, false),
                // with a seed it has hills and rivers
                request.has("seed") ? WorldPresets::createNormalWorldDimensions : WorldPresets::createFlatWorldDimensions, new TitleScreen());
            case "server" -> {
                MinecraftServer server = minecraft.getSingleplayerServer();
                server.execute(() -> server.getCommands().performPrefixedCommand(server.createCommandSourceStack(), request.get("command").getAsString()));
            }
            case "key" -> {
                var callback = GLFW.glfwSetKeyCallback(window, null);
                GLFW.glfwSetKeyCallback(window, callback);
                callback.invoke(window, number(request, "key"), 0, number(request, "action"), number(request, "mods"));
            }
            case "type" -> {
                var callback = GLFW.glfwSetCharCallback(window, null);
                GLFW.glfwSetCharCallback(window, callback);
                request.get("text").getAsString().codePoints().forEach(point -> callback.invoke(window, point));
            }
            case "button" -> {
                var callback = GLFW.glfwSetMouseButtonCallback(window, null);
                GLFW.glfwSetMouseButtonCallback(window, callback);
                callback.invoke(window, number(request, "button"), number(request, "action"), 0);
            }
            case "scroll" -> {
                var callback = GLFW.glfwSetScrollCallback(window, null);
                GLFW.glfwSetScrollCallback(window, callback);
                callback.invoke(window, 0, 1);
            }
            case "move" -> {
                var callback = GLFW.glfwSetCursorPosCallback(window, null);
                GLFW.glfwSetCursorPosCallback(window, callback);
                callback.invoke(window, number(request, "x"), number(request, "y"));
            }
            // what the window reports when the focus changes, without changing it for the person at this computer
            case "focus_event" -> {
                var callback = GLFW.glfwSetWindowFocusCallback(window, null);
                GLFW.glfwSetWindowFocusCallback(window, callback);
                asked_focus = true;
                callback.invoke(window, request.get("focused").getAsBoolean());
                asked_focus = false;
            }
            case "reload" -> minecraft.reloadResourcePacks(); // as when a server sends a resource pack
            case "toggles" -> {
                minecraft.options.toggleAttack().set(request.get("on").getAsBoolean());
                minecraft.options.toggleCrouch().set(request.get("on").getAsBoolean());
                minecraft.options.toggleSprint().set(request.get("on").getAsBoolean());
            }
            case "minimize" -> GLFW.glfwIconifyWindow(window);
            case "restore" -> GLFW.glfwRestoreWindow(window);
            case "take_focus" -> GLFW.glfwFocusWindow(window);
            case "record" -> {
                if (record != null) answer.add("ticks", record);
                record = request.get("on").getAsBoolean() ? new JsonArray() : null;
            }
            case "film" -> {
                film = request.has("name") ? request.get("name").getAsString() : null;
                pictures = 0;
            }
            case "screenshot" -> Screenshot.grab(minecraft.gameDirectory, request.get("name").getAsString(), minecraft.getMainRenderTarget(), 1, done -> { });
            default -> throw new IllegalArgumentException("unknown op");
        }
        return answer;
    }

    /** What the mod knows of the creature it aims at. It tells nobody else, so this looks inside it. */
    private static void hands(JsonObject row) {
        try {
            Object motor = inside(null, MindcraftClient.class, "motor");
            Object aim = inside(motor, motor.getClass(), "aim");
            if (aim == null || !aim.getClass().getSimpleName().equals("Creature")) return;
            row.addProperty("aim", String.valueOf(aim));
            row.addProperty("unseen", (Integer) inside(motor, motor.getClass(), "unseen"));
            row.addProperty("creature", String.valueOf(inside(motor, motor.getClass(), "creature")));
            var can = motor.getClass().getDeclaredMethod("canStrike", int.class);
            can.setAccessible(true);
            int id = (Integer) inside(aim, aim.getClass(), "id");
            row.addProperty("can", (Boolean) can.invoke(motor, id));
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException(e);
        }
    }

    private static Object inside(Object of, Class<?> type, String name) throws ReflectiveOperationException {
        var field = type.getDeclaredField(name);
        field.setAccessible(true);
        return field.get(of);
    }

    private static int number(JsonObject request, String name) {
        return request.has(name) ? request.get(name).getAsInt() : 0;
    }

    private static void status(Minecraft minecraft, JsonObject answer) {
        long window = minecraft.getWindow().handle();
        answer.addProperty("screen", minecraft.screen == null ? null : minecraft.screen.getClass().getSimpleName());
        answer.addProperty("overlay", minecraft.getOverlay() != null);
        answer.addProperty("focused", minecraft.getWindow().isFocused());
        answer.addProperty("really_focused", GLFW.glfwGetWindowAttrib(window, GLFW.GLFW_FOCUSED) == GLFW.GLFW_TRUE);
        answer.addProperty("minimized", GLFW.glfwGetWindowAttrib(window, GLFW.GLFW_ICONIFIED) == GLFW.GLFW_TRUE);
        answer.addProperty("grabbed", minecraft.mouseHandler.isMouseGrabbed());
        answer.addProperty("paused", minecraft.isPaused());
        answer.addProperty("bot", MindcraftClient.botHasControl());
        answer.addProperty("label", MindcraftClient.labelText());
        answer.addProperty("fps", minecraft.getFps());
        JsonArray down = new JsonArray();
        for (var mapping : minecraft.options.keyMappings) if (mapping.isDown()) down.add(mapping.getName());
        answer.add("down", down);
        JsonArray lines = new JsonArray();
        said.forEach(lines::add);
        answer.add("said", lines);
        JsonArray changes = new JsonArray();
        outside_focus.forEach(changes::add);
        answer.add("outside_focus", changes);
        if (minecraft.player == null) return;
        answer.addProperty("x", minecraft.player.getX());
        answer.addProperty("y", minecraft.player.getY());
        answer.addProperty("z", minecraft.player.getZ());
        answer.addProperty("yaw", minecraft.player.getYRot());
        answer.addProperty("pitch", minecraft.player.getXRot());
    }
}
