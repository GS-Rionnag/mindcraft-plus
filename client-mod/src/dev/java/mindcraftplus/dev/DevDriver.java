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
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import mindcraftplus.client.MindcraftClient;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.rendering.v1.hud.HudElementRegistry;
import net.minecraft.client.KeyMapping;
import net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents;
import net.minecraft.client.Minecraft;
import net.minecraft.client.Screenshot;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.commands.CommandSource;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.network.chat.Component;
import net.minecraft.network.protocol.Packet;
import net.minecraft.network.protocol.game.ServerboundChatCommandPacket;
import net.minecraft.network.protocol.game.ServerboundChatCommandSignedPacket;
import net.minecraft.network.protocol.game.ServerboundChatPacket;
import net.minecraft.resources.Identifier;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.tags.FluidTags;
import net.minecraft.world.Container;
import net.minecraft.world.Difficulty;
import net.minecraft.world.SimpleMenuProvider;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.item.ItemEntity;
import net.minecraft.world.entity.monster.Enemy;
import net.minecraft.world.inventory.AbstractCraftingMenu;
import net.minecraft.world.inventory.ChestMenu;
import net.minecraft.world.inventory.RecipeBookType;
import net.minecraft.world.inventory.Slot;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.GameType;
import net.minecraft.world.level.LevelSettings;
import net.minecraft.world.level.WorldDataConfiguration;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.levelgen.WorldOptions;
import net.minecraft.world.level.levelgen.presets.WorldPresets;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.EntityHitResult;
import net.minecraft.world.phys.Vec3;
import net.minecraft.world.phys.shapes.VoxelShape;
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

    /** What the client sends waits here for lag milliseconds, in order, as if the server were far away. */
    private static final ScheduledExecutorService wire = Executors.newSingleThreadScheduledExecutor(work -> {
        Thread thread = new Thread(work, "mindcraft-dev-lag");
        thread.setDaemon(true);
        return thread;
    });
    private static final AtomicInteger on_the_way = new AtomicInteger();
    private static volatile int lag;

    /** @return whether the packet is sent later, by running send again */
    public static boolean delay(Runnable send) {
        // what comes after a delayed packet must not overtake it when the lag ends
        if (Thread.currentThread().getName().equals("mindcraft-dev-lag") || lag == 0 && on_the_way.get() == 0) return false;
        on_the_way.incrementAndGet();
        wire.schedule(() -> {
            send.run();
            on_the_way.decrementAndGet();
        }, lag, TimeUnit.MILLISECONDS);
        return true;
    }

    public static void focusChanged(boolean focused) {
        if (!asked_focus) outside_focus.add((focused ? "gained " : "lost ") + java.time.LocalTime.now());
    }

    /** Where the player was after each tick, while asked to write it down. For lab/movement. */
    private static JsonArray record;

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
            row.add(minecraft.player.getXRot());
            record.add(row);
        }
    }

    public static void sent(Packet<?> packet) {
        switch (packet) {
            case ServerboundChatPacket chat -> said.add(chat.message());
            case ServerboundChatCommandPacket command -> said.add("/" + command.command());
            case ServerboundChatCommandSignedPacket command -> said.add("/" + command.command());
            default -> { }
        }
    }

    // how the head moved, a tick after the other: yaw, pitch and flags. Up to an hour, in case nobody asks for it
    private static final int MOST_MOTION = 3 * 20 * 3600;
    private static final int ACTING = 1;
    static final int BREAK = 2;
    private static final double MOVED_BY_SERVER = 8; // blocks in a tick, which no player walks or falls
    private static JsonArray motion = new JsonArray();
    private static LocalPlayer watched;
    private static Vec3 watchedAt = Vec3.ZERO;
    private static boolean moved;
    // of the last tick in which the player lived
    private static JsonArray last_head;
    private static JsonArray last_body;

    private static void watchTick(Minecraft minecraft) {
        JsonArray before = last_body;
        watchHead(minecraft);
        Tape.tick(minecraft, last_head, last_body, last_body != before);
    }

    private static void watchHead(Minecraft minecraft) {
        LocalPlayer player = minecraft.player;
        // coming back to life makes a new player, looking elsewhere
        boolean other = player != watched;
        watched = player;
        if (player == null) return;
        moved |= other || player.isDeadOrDying() || player.position().distanceTo(watchedAt) > MOVED_BY_SERVER;
        watchedAt = player.position();
        if (player.isDeadOrDying()) return;
        boolean acting = player.swinging || player.isUsingItem() || minecraft.options.keyAttack.isDown() || minecraft.options.keyUse.isDown();
        last_head = new JsonArray();
        last_head.add(Math.round(player.getYRot() * 100) / 100.0);
        last_head.add(Math.round(player.getXRot() * 100) / 100.0);
        last_head.add((acting ? ACTING : 0) | (moved ? BREAK : 0));
        moved = false;
        last_body = new JsonArray();
        watchBody(minecraft, player, last_body);
        if (motion.size() >= MOST_MOTION) return;
        motion.addAll(last_head);
        body.addAll(last_body);
    }

    // what the body did in the same ticks: milliseconds, x, y, z, keys, health, the drop under the middle of the feet, whether it
    // stands, how many it carries of the item that was asked for, and the tick of the world, which pictures have too. Then what tells how
    // fast it could have been: see watchChances. lib/ticks.js reads them in this order
    private static final int DEEPEST = 9; // blocks. Lava counts as this deep
    private static JsonArray body = new JsonArray();
    private static String counted = "";

    private static void watchBody(Minecraft minecraft, LocalPlayer player, JsonArray body) {
        var options = minecraft.options;
        int keys = 0;
        var watched_keys = List.of(options.keyUp, options.keyDown, options.keyLeft, options.keyRight, options.keyJump, options.keyShift,
            options.keySprint, options.keyAttack, options.keyUse);
        for (int i = 0; i < watched_keys.size(); i++) if (watched_keys.get(i).isDown()) keys |= 1 << i;
        int carried = 0;
        for (int i = 0; !counted.isEmpty() && i < player.getInventory().getContainerSize(); i++) {
            ItemStack stack = player.getInventory().getItem(i);
            if (BuiltInRegistries.ITEM.getKey(stack.getItem()).getPath().equals(counted)) carried += stack.getCount();
        }
        body.add(System.nanoTime() / 1_000_000);
        for (double at : new double[] {player.getX(), player.getY(), player.getZ()}) body.add(Math.round(at * 1000) / 1000.0);
        body.add(keys);
        body.add(Math.round(player.getHealth() * 10) / 10.0);
        body.add(dropUnder(player));
        body.add(player.onGround() ? 1 : 0);
        body.add(carried);
        body.add(player.level().getGameTime());
        watchChances(minecraft, player, body);
    }

    private static final double FAR = 6; // blocks, beyond which no foe is looked for
    private static final double HIGHEST = 4; // blocks above the feet, from which a ceiling no longer matters

    /** State bits, the free height above the feet or -1, the slipperiness and the slowness of the ground, food, the charge of a blow, and how far off a foe is or -1. */
    private static void watchChances(Minecraft minecraft, LocalPlayer player, JsonArray body) {
        boolean[] states = {player.isSprinting(), player.isInWater(), player.onClimbable(), player.horizontalCollision && !player.minorHorizontalCollision,
            player.verticalCollision && !player.verticalCollisionBelow, player.isUsingItem(), minecraft.screen != null, minecraft.gameMode.isDestroying(),
            player.isSwimming(), player.isCrouching(), minecraft.hitResult instanceof EntityHitResult hit && isFoe(hit.getEntity())};
        int state = 0;
        for (int i = 0; i < states.length; i++) if (states[i]) state |= 1 << i;
        body.add(state);
        AABB box = player.getBoundingBox();
        double free = HIGHEST;
        for (VoxelShape shape : player.level().getBlockCollisions(player, box.setMinY(box.maxY - 0.01).setMaxY(player.getY() + HIGHEST)))
            free = Math.min(free, shape.min(Direction.Axis.Y) - player.getY());
        body.add(free < HIGHEST ? Math.round(free * 100) / 100.0 : -1);
        var ground = player.level().getBlockState(player.getBlockPosBelowThatAffectsMyMovement()).getBlock();
        body.add(ground.getFriction());
        body.add(ground.getSpeedFactor());
        body.add(player.getFoodData().getFoodLevel());
        body.add(Math.round(player.getAttackStrengthScale(0.5F) * 100) / 100.0);
        double nearest = FAR;
        Vec3 eye = player.getEyePosition();
        for (Entity entity : player.level().getEntities(player, box.inflate(FAR), entity -> isFoe(entity) && entity.isAlive()))
            if (player.hasLineOfSight(entity)) nearest = Math.min(nearest, Math.sqrt(entity.getBoundingBox().distanceToSqr(eye)));
        body.add(nearest < FAR ? Math.round(nearest * 100) / 100.0 : -1);
    }

    private static boolean isFoe(Entity entity) {
        return entity instanceof Enemy || entity.getId() == Happenings.struck_id;
    }

    private static int dropUnder(LocalPlayer player) {
        BlockPos feet = BlockPos.containing(player.getX(), player.getY() - 0.01, player.getZ());
        for (int down = 0; down < DEEPEST; down++) {
            var at = feet.below(down);
            var state = player.level().getBlockState(at);
            if (state.getFluidState().is(FluidTags.LAVA)) return DEEPEST;
            if (!state.getFluidState().isEmpty() || !state.getCollisionShape(player.level(), at).isEmpty()) return down;
        }
        return DEEPEST;
    }

    // the same for every frame: milliseconds, yaw, pitch. The mouse moves with the frames, so ticks would miss a jitter
    private static final int MOST_FRAMES = 3 * 60 * 3600;
    private static JsonArray frames = new JsonArray();

    /** Writes down every few seconds how evenly the game runs, for the program that decides whether the machine can hold another. */
    private static void tellPace(Path file) {
        Thread teller = new Thread(() -> {
            try {
                while (true) {
                    Thread.sleep(5000);
                    boolean playing = Minecraft.getInstance().player != null;
                    Files.writeString(file, "{\"playing\":" + playing + ",\"ticks\":" + tick_pace.lately() + ",\"frames\":" + frame_pace.lately() + "}");
                }
            } catch (IOException | InterruptedException gone) {
                // the test has ended and its folder is gone
            }
        }, "mindcraft-dev-pace");
        teller.setDaemon(true);
        teller.start();
    }

    private static final Pace frame_pace = new Pace();
    private static final Pace tick_pace = new Pace(); // of the client: 50 when it keeps up
    private static final Pace server_pace = new Pace(); // the work of a tick of the world, which has 50 at most
    private static long server_tick;

    private static void watchFrame() {
        LocalPlayer player = Minecraft.getInstance().player;
        frame_pace.beat();
        if (player == null) return;
        Tape.frame(player);
        if (frames.size() >= MOST_FRAMES) return;
        frames.add(System.nanoTime() / 1_000_000);
        frames.add(Math.round(player.getYRot() * 1000) / 1000.0);
        frames.add(Math.round(player.getXRot() * 1000) / 1000.0);
    }

    private static String film; // the beginning of the names of the pictures, or null
    private static int pictures;

    private static void takePicture(Minecraft minecraft) {
        if (film == null || minecraft.player == null || minecraft.isPaused()) return;
        Screenshot.grab(minecraft.gameDirectory, film + String.format("%05d.png", pictures++), minecraft.getMainRenderTarget(), 1, done -> { });
    }

    // how it digs, for every tick: whether attack is down, how far the crack is (0 to 9, -1 without one), whether the block with
    // the crack broke, yaw and pitch
    private static final int MOST_DIGGING = 5 * 20 * 600;
    private static JsonArray digging = new JsonArray();
    private static BlockPos cracked;

    private static void watchDigging(Minecraft minecraft) {
        LocalPlayer player = minecraft.player;
        if (player == null || digging.size() >= MOST_DIGGING) return;
        int crack = minecraft.gameMode.getDestroyStage();
        boolean broke = cracked != null && minecraft.level.getBlockState(cracked).isAir();
        cracked = crack >= 0 && minecraft.hitResult instanceof BlockHitResult hit ? hit.getBlockPos().immutable() : null;
        digging.add(minecraft.options.keyAttack.isDown() ? 1 : 0);
        digging.add(crack);
        digging.add(broke ? 1 : 0);
        digging.add(Math.round(player.getYRot() * 100) / 100.0);
        digging.add(Math.round(player.getXRot() * 100) / 100.0);
    }

    @Override
    public void onInitializeClient() {
        String port = System.getenv("MINDCRAFT_DEV_PORT");
        if (port == null) return;
        ClientTickEvents.END_CLIENT_TICK.register(DevDriver::writeDown);
        FineTimer.keep();
        ClientTickEvents.END_CLIENT_TICK.register(DevDriver::watchTick);
        Happenings.watch();
        ClientTickEvents.END_CLIENT_TICK.register(minecraft -> tick_pace.beat());
        String pace_file = System.getenv("MINDCRAFT_DEV_PACE_FILE");
        if (pace_file != null) tellPace(Path.of(pace_file));
        ServerTickEvents.START_SERVER_TICK.register(server -> server_tick = System.nanoTime());
        ServerTickEvents.END_SERVER_TICK.register(server -> server_pace.add(System.nanoTime() - server_tick));
        ClientTickEvents.END_CLIENT_TICK.register(DevDriver::watchDigging);
        ClientTickEvents.END_CLIENT_TICK.register(DevDriver::takePicture);
        HudElementRegistry.addLast(Identifier.fromNamespaceAndPath("mindcraft-client-dev", "frames"), (graphics, delta) -> {
            watchFrame();
            String number = Film.number();
            if (number != null) graphics.text(Minecraft.getInstance().font, number, 4, 4, 0xFFFFFFFF);
        });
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
                    // not by way of the render thread, which would drop a frame each time it waits for the world
                    String op = request.get("op").getAsString();
                    if (op.equals("console")) console(minecraft.getSingleplayerServer(), request, answer);
                    else if (op.equals("view")) Drawing.view(request, answer);
                    else if (op.equals("survey")) Survey.make(minecraft.getSingleplayerServer(), request, answer);
                    else if (op.equals("digest")) Survey.digest(minecraft.getSingleplayerServer(), request, answer);
                    else if (op.equals("save_world")) {
                        // all of it, with the player, while it goes on
                        MinecraftServer server = minecraft.getSingleplayerServer();
                        server.submit(() -> server.saveEverything(true, true, true)).join();
                    } else if (op.equals("tape")) {
                        tape(minecraft, request, answer, out);
                        if (!request.has("stop")) continue;
                    } else if (op.equals("video")) {
                        try {
                            Video.start(request);
                        } catch (OutOfMemoryError e) { // the test goes on without it
                            throw new IllegalStateException("no memory for a video", e);
                        }
                    }
                    else if (op.equals("screenshot") && Drawing.WINDOWLESS) {
                        // it has to be drawn first. The answer comes when it is taken, and other requests go on meanwhile
                        minecraft.execute(() -> {
                            handle(minecraft, request);
                            Drawing.later(() -> {
                                JsonObject taken = new JsonObject();
                                taken.add("id", request.get("id"));
                                out.println(taken);
                            });
                        });
                        continue;
                    } else answer = minecraft.submit(() -> handle(minecraft, request)).join();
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

    /**
     * Writes the run down in a folder while it is played, see Tape, until stop. With film {width, height, per_tick} also what the player
     * sees, see Film: then it begins, and the answer comes, when the chunks around can be seen. Stop answers when the film is a whole file.
     */
    private static void tape(Minecraft minecraft, JsonObject request, JsonObject answer, PrintWriter out) {
        if (request.has("stop")) {
            Film film = minecraft.submit(() -> {
                answer.addProperty("rows", Tape.stop());
                return Film.stop();
            }).join();
            if (film != null) film.finish(answer);
            return;
        }
        Path folder = Path.of(request.get("folder").getAsString());
        Runnable begin = () -> {
            JsonObject begun = new JsonObject();
            try {
                if (request.has("film")) Film.start(folder, request.getAsJsonObject("film"));
                Tape.start(folder);
            } catch (RuntimeException failed) {
                begun.addProperty("error", failed.toString());
            }
            begun.add("id", request.get("id"));
            out.println(begun);
        };
        minecraft.execute(() -> {
            if (!request.has("film") || !Drawing.later(begin)) begin.run();
        });
    }

    /** Whether what is drawn goes into a film. */
    public static boolean filming() {
        return Film.on();
    }

    /** Runs a command on the world's console and gives what it said, as RCON does on a server. */
    private static void console(MinecraftServer server, JsonObject request, JsonObject answer) {
        if (server == null) throw new IllegalStateException("no world is open");
        StringBuilder text = new StringBuilder();
        CommandSource console = new CommandSource() {
            @Override public void sendSystemMessage(Component message) { text.append(message.getString()); }
            @Override public boolean acceptsSuccess() { return true; }
            @Override public boolean acceptsFailure() { return true; }
            @Override public boolean shouldInformAdmins() { return false; }
        };
        server.submit(() -> server.getCommands().performPrefixedCommand(
            server.createCommandSourceStack().withSource(console), request.get("command").getAsString())).join();
        answer.addProperty("text", text.toString());
    }

    private static JsonObject handle(Minecraft minecraft, JsonObject request) {
        long window = minecraft.getWindow().handle();
        JsonObject answer = new JsonObject();
        switch (request.get("op").getAsString()) {
            case "status" -> {
                status(minecraft, answer);
                answer.addProperty("card", Change.onCard() || Change.busy() || Video.waits());
            }
            case "world" -> minecraft.createWorldOpenFlows().createFreshLevel(request.get("name").getAsString(),
                new LevelSettings("test", GameType.SURVIVAL,
                    new LevelSettings.DifficultySettings(Difficulty.PEACEFUL, false, false), true, WorldDataConfiguration.DEFAULT),
                new WorldOptions(request.has("seed") ? request.get("seed").getAsLong() : 1, false, false),
                // with a seed it has hills and rivers
                request.has("seed") ? WorldPresets::createNormalWorldDimensions : WorldPresets::createFlatWorldDimensions, new TitleScreen());
            case "open_world" -> minecraft.createWorldOpenFlows().openWorld(request.get("name").getAsString(), () -> minecraft.setScreen(new TitleScreen()));
            case "leave" -> minecraft.disconnectFromWorld(net.minecraft.network.chat.Component.literal("test")); // saves it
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
            // what a click on text in chat, a book or a dialog of the server runs
            case "clicked_command" -> minecraft.player.connection.sendUnattendedCommand(request.get("command").getAsString(), minecraft.screen);
            case "timing" -> {
                double[] taken = MindcraftClient.timing().take();
                answer.addProperty("mean", taken[0]);
                answer.addProperty("worst", taken[1]);
                answer.addProperty("ticks", taken[2]);
            }
            case "resize" -> GLFW.glfwSetWindowSize(window, number(request, "width"), number(request, "height"));
            case "lag" -> lag = number(request, "ms");
            case "gui_scale" -> {
                minecraft.options.guiScale().set(number(request, "scale"));
                minecraft.resizeGui();
            }
            // a menu nobody asked for, as a server can open one
            case "foreign_menu" -> {
                MinecraftServer server = minecraft.getSingleplayerServer();
                server.execute(() -> server.getPlayerList().getPlayers().getFirst().openMenu(new SimpleMenuProvider(
                    (id, inventory, player) -> ChestMenu.threeRows(id, inventory), Component.literal("Put all your items in here"))));
            }
            // lets a second player of the test in, from this computer only: not announced, and with no account asked for
            case "open" -> open(minecraft.getSingleplayerServer(), number(request, "port"));
            case "pause_unfocused" -> minecraft.options.pauseOnLostFocus = request.get("on").getAsBoolean();
            case "recipe_book" -> minecraft.player.getRecipeBook().setOpen(RecipeBookType.CRAFTING, request.get("open").getAsBoolean());
            // what there is of every item, as the server has it: with the player, in screens, on the ground and in boxes near spawn
            case "items" -> {
                MinecraftServer server = minecraft.getSingleplayerServer();
                return server.submit(() -> items(server)).join();
            }
            // how the head and the body moved since this was last asked. item: what to count from now on
            case "motion" -> {
                answer.add("samples", motion);
                answer.add("frames", frames);
                answer.add("body", body);
                answer.add("happenings", Happenings.take());
                motion = new JsonArray();
                frames = new JsonArray();
                body = new JsonArray();
                counted = request.has("item") ? request.get("item").getAsString() : "";
            }
            case "digging" -> {
                answer.add("ticks", digging);
                digging = new JsonArray();
            }
            // a picture every tick, until it is asked again without a name
            case "film" -> {
                if (Drawing.WINDOWLESS && request.has("name")) needsWindow(); // nothing is drawn, so each picture would be an old one
                film = request.has("name") ? request.get("name").getAsString() : null;
                pictures = 0;
            }
            case "reload" -> minecraft.reloadResourcePacks(); // as when a server sends a resource pack
            case "respawn" -> minecraft.player.respawn(); // as the button on the screen of a dead player does
            case "toggles" -> {
                minecraft.options.toggleAttack().set(request.get("on").getAsBoolean());
                minecraft.options.toggleCrouch().set(request.get("on").getAsBoolean());
                minecraft.options.toggleSprint().set(request.get("on").getAsBoolean());
            }
            case "minimize" -> {
                if (Drawing.WINDOWLESS) needsWindow();
                GLFW.glfwIconifyWindow(window);
            }
            case "restore" -> {
                if (Drawing.WINDOWLESS) needsWindow();
                GLFW.glfwRestoreWindow(window);
            }
            case "take_focus" -> {
                if (Drawing.WINDOWLESS) needsWindow();
                GLFW.glfwFocusWindow(window);
            }
            // how evenly it ran since this was last asked
            case "pace" -> {
                answer.add("video", Video.rate());
                answer.add("frames", frame_pace.take());
                answer.add("ticks", tick_pace.take());
                answer.add("server", server_pace.take());
                answer.addProperty("drawn", Drawing.count());
                answer.add("draws", Drawing.draw_pace.take()); // work of this thread for a picture
                answer.add("fetches", Drawing.fetch_pace.take()); // and for bringing one of a video
                JsonArray changes = new JsonArray(); // between the processor and the graphics card
                Video.changes.forEach(changes::add);
                Video.changes.clear();
                answer.add("changes", changes);
            }
            case "record" -> {
                if (record != null) answer.add("ticks", record);
                record = request.get("on").getAsBoolean() ? new JsonArray() : null;
            }
            case "blocks" -> blocks(minecraft.getSingleplayerServer(), request, answer);
            case "screenshot" -> Screenshot.grab(minecraft.gameDirectory, request.get("name").getAsString(), minecraft.getMainRenderTarget(), 1, done -> { });
            default -> throw new IllegalArgumentException("unknown op");
        }
        return answer;
    }

    private static MinecraftServer opened;

    private static void open(MinecraftServer server, int port) {
        if (server == opened) return;
        server.submit(() -> {
            server.setUsesAuthentication(false);
            try {
                server.getConnection().startTcpServerListener(InetAddress.getLoopbackAddress(), port);
            } catch (IOException taken) {
                throw new IllegalStateException(taken);
            }
        }).join();
        opened = server;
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

    /** Windows would show a hidden window when it is told this. */
    private static void needsWindow() {
        throw new IllegalStateException("this needs a game with a window: set CLIENT_TEST_WINDOW=1");
    }

    private static JsonObject items(MinecraftServer server) {
        ServerPlayer player = server.getPlayerList().getPlayers().getFirst();
        ServerLevel level = player.level();
        JsonObject answer = new JsonObject();
        JsonObject own = new JsonObject();
        JsonObject screen = new JsonObject();
        JsonObject ground = new JsonObject();
        JsonObject boxes = new JsonObject();
        for (int i = 0; i < player.getInventory().getContainerSize(); i++) count(own, player.getInventory().getItem(i));
        count(screen, player.containerMenu.getCarried());
        if (player.containerMenu instanceof AbstractCraftingMenu crafting) for (Slot slot : crafting.getInputGridSlots()) count(screen, slot.getItem());
        for (Entity entity : level.getAllEntities()) if (entity instanceof ItemEntity item) count(ground, item.getItem());
        for (BlockPos at : BlockPos.betweenClosed(-12, -60, -12, 12, -55, 12)) {
            if (level.getBlockEntity(at) instanceof Container box) for (int i = 0; i < box.getContainerSize(); i++) count(boxes, box.getItem(i));
        }
        answer.add("own", own);
        answer.add("screen", screen);
        answer.add("ground", ground);
        answer.add("boxes", boxes);
        return answer;
    }

    private static void count(JsonObject counts, ItemStack stack) {
        if (stack.isEmpty()) return;
        String name = BuiltInRegistries.ITEM.getKey(stack.getItem()).getPath();
        counts.addProperty(name, number(counts, name) + stack.getCount());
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
        answer.addProperty("width", minecraft.getWindow().getScreenWidth());
        answer.addProperty("height", minecraft.getWindow().getScreenHeight());
        answer.addProperty("gui_scale", minecraft.getWindow().getGuiScale());
        answer.addProperty("fps", minecraft.getFps());
        answer.addProperty("windowless", Drawing.WINDOWLESS);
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
        answer.addProperty("health", minecraft.player.getHealth());
        answer.addProperty("food", minecraft.player.getFoodData().getFoodLevel());
    }
}
