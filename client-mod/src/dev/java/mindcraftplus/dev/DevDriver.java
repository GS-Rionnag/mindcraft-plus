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
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import mindcraftplus.client.MindcraftClient;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.Screenshot;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.network.protocol.Packet;
import net.minecraft.network.protocol.game.ServerboundChatCommandPacket;
import net.minecraft.network.protocol.game.ServerboundChatCommandSignedPacket;
import net.minecraft.network.protocol.game.ServerboundChatPacket;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.Difficulty;
import net.minecraft.world.level.GameType;
import net.minecraft.world.level.LevelSettings;
import net.minecraft.world.level.WorldDataConfiguration;
import net.minecraft.world.level.block.state.BlockState;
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

    /** Where the player was after each tick, while asked to write it down. For lab/movement. */
    private static JsonArray record;
    private static String film; // the beginning of the names of the pictures, or null
    private static int pictures;

    private static void writeDown(Minecraft minecraft) {
        if (minecraft.player == null || minecraft.isPaused()) return;
        if (record != null) {
            JsonArray row = new JsonArray();
            row.add(minecraft.player.getX());
            row.add(minecraft.player.getY());
            row.add(minecraft.player.getZ());
            row.add(minecraft.player.getYRot());
            row.add(minecraft.player.onGround());
            row.add(minecraft.player.isSprinting());
            row.add(minecraft.player.getHealth());
            row.add(minecraft.player.verticalCollision && !minecraft.player.verticalCollisionBelow);
            int keys = 0;
            var options = minecraft.options;
            KeyMapping[] all = {options.keyUp, options.keyDown, options.keyLeft, options.keyRight, options.keyJump, options.keySprint, options.keyShift};
            for (int i = 0; i < all.length; i++) if (all[i].isDown()) keys |= 1 << i;
            row.add(keys);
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
            case "blocks" -> blocks(minecraft.getSingleplayerServer(), request, answer);
            case "film" -> {
                film = request.has("name") ? request.get("name").getAsString() : null;
                pictures = 0;
            }
            case "screenshot" -> Screenshot.grab(minecraft.gameDirectory, request.get("name").getAsString(), minecraft.getMainRenderTarget(), 1, done -> { });
            default -> throw new IllegalArgumentException("unknown op");
        }
        return answer;
    }

    /**
     * Every block between two corners, whether seen or not, so that a test knows the ground it is on. types: {name, bottom,
     * top, liquid, odd}, runs: [type, how many times, ...] with x fastest, then z, then y. odd: not as wide as a block.
     */
    private static void blocks(MinecraftServer server, JsonObject request, JsonObject answer) {
        int[] low = {number(request, "x1"), number(request, "y1"), number(request, "z1")}, high = {number(request, "x2"), number(request, "y2"), number(request, "z2")};
        server.submit(() -> {
            var level = server.overworld();
            Map<BlockState, Integer> ids = new HashMap<>();
            JsonArray types = new JsonArray(), runs = new JsonArray();
            int last = -1, count = 0;
            for (int y = low[1]; y <= high[1]; y++) for (int z = low[2]; z <= high[2]; z++) for (int x = low[0]; x <= high[0]; x++) {
                BlockPos at = new BlockPos(x, y, z);
                BlockState state = level.getBlockState(at);
                Integer id = ids.get(state);
                if (id == null) {
                    ids.put(state, id = types.size());
                    JsonObject type = new JsonObject();
                    type.addProperty("name", BuiltInRegistries.BLOCK.getKey(state.getBlock()).getPath());
                    var shape = state.getCollisionShape(level, at);
                    if (!shape.isEmpty()) {
                        var box = shape.bounds();
                        type.addProperty("bottom", box.minY);
                        type.addProperty("top", box.maxY);
                        if (box.getXsize() < 1 || box.getZsize() < 1) type.addProperty("odd", true);
                    }
                    if (!state.getFluidState().isEmpty()) type.addProperty("liquid", true);
                    if (!state.canOcclude()) type.addProperty("clear", true);
                    types.add(type);
                }
                if (id != last) {
                    if (count > 0) {
                        runs.add(last);
                        runs.add(count);
                    }
                    last = id;
                    count = 0;
                }
                count++;
            }
            runs.add(last);
            runs.add(count);
            answer.add("types", types);
            answer.add("runs", runs);
        }).join();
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
