package mindcraftplus.client;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.mojang.blaze3d.platform.InputConstants;
import com.mojang.brigadier.arguments.StringArgumentType;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.function.Predicate;
import mindcraftplus.client.control.Guard;
import mindcraftplus.client.input.InputOut;
import mindcraftplus.client.link.Link;
import mindcraftplus.client.motor.Human;
import mindcraftplus.client.motor.Motor;
import mindcraftplus.client.motor.OwnSlot;
import mindcraftplus.client.reader.Hands;
import mindcraftplus.client.reader.Hurt;
import mindcraftplus.client.reader.Reader;
import mindcraftplus.client.reader.Seen;
import mindcraftplus.client.reader.Sight;
import mindcraftplus.client.screen.Screens;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.command.v2.ClientCommandRegistrationCallback;
import net.fabricmc.fabric.api.client.command.v2.ClientCommands;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.keymapping.v1.KeyMappingHelper;
import net.fabricmc.fabric.api.client.message.v1.ClientSendMessageEvents;
import net.fabricmc.fabric.api.client.networking.v1.ClientPlayConnectionEvents;
import net.fabricmc.fabric.api.client.rendering.v1.hud.HudElementRegistry;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.screens.ChatScreen;
import net.minecraft.client.input.KeyEvent;
import net.minecraft.client.input.MouseButtonInfo;
import net.minecraft.core.BlockPos;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.Identifier;
import net.minecraft.world.phys.Vec3;

/** Puts the parts together: who has control, what Node asks for, and what the owner sees. Runs on the game's thread. */
public final class MindcraftClient implements ClientModInitializer {
    private static final int PROTOCOL = 8;
    private static final double AIM_ROOM = 0.1; // blocks
    private static final int MAX_POSITIONS = 512;
    private static final int MAX_NAME = 24;
    private static final int MAX_WHY = 40;
    // ticks in which Escape may be pressed to get from a menu back into the game when the bot takes over
    private static final int SETTLE_TICKS = 8;

    private static final Link link = new Link();
    private static final Guard guard = new Guard();
    private static final Motor motor = new Motor();
    private static final Screens screens = new Screens(MindcraftClient::reply);
    private static final Map<Integer, Sight.Sweep> sweeps = new LinkedHashMap<>();
    private static final Seen seen = new Seen();
    private static final Hurt hurt = new Hurt();
    private static KeyMapping stopKey;
    private static boolean botHasControl;
    private static String driver = ""; // who plays when the bot has control, for the label
    private static String why = ""; // why the bot has control, when that is not for a driver
    private static boolean wasConnected;
    private static int settle;
    private static String waitingFor;

    @Override
    public void onInitializeClient() {
        KeyMapping.Category category = KeyMapping.Category.register(id("main"));
        // not bound to begin with: any key stops the bot while it plays. This one also stops it while it thinks
        stopKey = KeyMappingHelper.registerKeyMapping(
            new KeyMapping("key.mindcraft-client.stop", InputConstants.UNKNOWN.getValue(), category));
        ClientTickEvents.START_CLIENT_TICK.register(MindcraftClient::startTick);
        ClientTickEvents.END_CLIENT_TICK.register(MindcraftClient::endTick);
        // not for a change of dimension, after which what was seen still holds
        ClientPlayConnectionEvents.JOIN.register((connection, sender, minecraft) -> seen.joined());
        HudElementRegistry.addLast(id("label"), (graphics, delta) -> label(graphics));
        ClientCommandRegistrationCallback.EVENT.register((dispatcher, context) -> dispatcher.register(
            ClientCommands.literal("bot")
                .executes(command -> command(""))
                .then(ClientCommands.literal("stop").executes(command -> command("stop")))
                .then(ClientCommands.literal("resume").executes(command -> command("resume")))
                .then(ClientCommands.argument("message", StringArgumentType.greedyString())
                    .executes(command -> command(StringArgumentType.getString(command, "message"))))));
        // /Bot is not a client command, so it would go to the server, with whatever the owner wrote to the bot
        ClientSendMessageEvents.ALLOW_COMMAND.register(text -> {
            String name = text.split(" ", 2)[0];
            if (name.equals("bot") || !name.toLowerCase(Locale.ROOT).equals("bot")) return true;
            command(text.substring(name.length()).trim());
            return false;
        });
        link.start();
    }

    private static Identifier id(String path) {
        return Identifier.fromNamespaceAndPath("mindcraft-client", path);
    }

    // ---- control ----

    public static boolean botHasControl() {
        return botHasControl;
    }

    private static String takeControl(Minecraft minecraft, String by, Human human) {
        if (minecraft.player == null) return "The game is not in a world.";
        if (minecraft.player.isDeadOrDying()) return "The player is dead. The owner has to respawn first.";
        String name = plain(by).trim();
        driver = name.length() > MAX_NAME ? name.substring(0, MAX_NAME) : name;
        why = "";
        if (!botHasControl) {
            botHasControl = true;
            settle = SETTLE_TICKS;
            motor.start(human);
            sendControl("taken");
        }
        return null;
    }

    /** What the hands may do, as src/body/human.js has it. */
    private static Human human(JsonObject given) {
        return Human.of(given.get("reaction_ms").getAsDouble(), pair(given, "turn_speed"), pair(given, "turn_sharpness"),
            given.get("clicks_per_second").getAsDouble());
    }

    private static double[] pair(JsonObject given, String name) {
        JsonArray values = given.getAsJsonArray(name);
        return new double[] {values.get(0).getAsDouble(), values.get(1).getAsDouble()};
    }

    /** @return whether a screen of the bot was open. It is closed now, unless that would have dropped something */
    private static boolean dropControl(String reason) {
        return dropControl(reason, OwnSlot.NONE);
    }

    private static boolean dropControl(String reason, OwnSlot own) {
        if (!botHasControl) return false;
        Minecraft minecraft = Minecraft.getInstance();
        boolean had_screen = screens.owns(minecraft);
        // while the bot still counts as in control, or a game in the background would not take the cursor back
        if (!screens.leave(minecraft)) say("[bot] Your inventory is full, so this screen is still open: closing it drops what is on the cursor or in the grid.");
        motor.stop(own);
        InputOut.forgetCursor();
        botHasControl = false;
        waitingFor = null;
        sendControl(reason);
        screens.forget("The owner has control.");
        return had_screen;
    }

    private static void sendControl(String reason) {
        JsonObject event = new JsonObject();
        event.addProperty("event", "control");
        event.addProperty("bot", botHasControl);
        event.addProperty("reason", reason);
        link.send(event);
    }

    private static Guard.Now now() {
        Minecraft minecraft = Minecraft.getInstance();
        return new Guard.Now(botHasControl, minecraft.getWindow().isFocused(), minecraft.screen instanceof ChatScreen);
    }

    private static boolean allow(Guard.Verdict verdict) {
        return allow(verdict, OwnSlot.NONE);
    }

    private static boolean allow(Guard.Verdict verdict, OwnSlot own) {
        // a key or click meant for the bot's screen must not reach the world, now that the screen is closed
        if (verdict == Guard.Verdict.STOP) return !dropControl("input", own);
        return verdict != Guard.Verdict.SWALLOW;
    }

    private static OwnSlot ownSlot(Predicate<KeyMapping> isEventKey) {
        return Motor.takesSlot(isEventKey) ? OwnSlot.KEY : OwnSlot.NONE;
    }

    private static boolean opensChat(Predicate<KeyMapping> isEventKey) {
        Minecraft minecraft = Minecraft.getInstance();
        return minecraft.screen == null && (isEventKey.test(minecraft.options.keyChat) || isEventKey.test(minecraft.options.keyCommand));
    }

    public static boolean allowKey(int action, KeyEvent event) {
        if (InputOut.emitting()) return true;
        Predicate<KeyMapping> isEventKey = mapping -> mapping.matches(event);
        boolean opens_chat = opensChat(isEventKey);
        boolean allowed = allow(guard.key(now(), action, event.key(), event.modifiers(), motor.holds(isEventKey), opens_chat), ownSlot(isEventKey));
        if (allowed && opens_chat && action == Guard.PRESS && botHasControl) motor.screenOpens();
        if (action != Guard.RELEASE && !botHasControl) motor.owned(isEventKey);
        return allowed;
    }

    public static boolean allowButton(int action, MouseButtonInfo button) {
        if (InputOut.emitting()) return true;
        InputConstants.Key key = InputConstants.Type.MOUSE.getOrCreate(button.button());
        Predicate<KeyMapping> isEventKey = mapping -> KeyMappingHelper.getBoundKeyOf(mapping).equals(key);
        boolean opens_chat = opensChat(isEventKey);
        boolean allowed = allow(guard.button(now(), action, motor.holds(isEventKey), opens_chat), ownSlot(isEventKey));
        if (allowed && opens_chat && action == Guard.PRESS && botHasControl) motor.screenOpens();
        if (action != Guard.RELEASE && !botHasControl) motor.owned(isEventKey);
        return allowed;
    }

    public static boolean allowScroll() {
        return InputOut.emitting() || allow(guard.scroll(now()), OwnSlot.SCROLL);
    }

    public static boolean allowMove() {
        return InputOut.emitting() || allow(guard.move(now()));
    }

    public static void cursorWillJump() {
        guard.cursorWillJump();
    }

    // ---- every tick and frame ----

    private static void startTick(Minecraft minecraft) {
        while (stopKey.consumeClick()) stopBot("key");
        receive(minecraft);
        if (!botHasControl) {
            motor.tickIdle();
            return;
        }
        // what opened it is still held down, and would open it again
        if (screens.opened(minecraft) || screens.clickedToOpen(minecraft)) motor.hold(Set.of(), null);
        if (minecraft.player == null) {
            dropControl("left");
        } else if (minecraft.player.isDeadOrDying()) {
            dropControl("died");
        } else if (screens.owns(minecraft)) {
            waitingFor = null;
            motor.rest();
            screens.tick();
        } else if (minecraft.screen instanceof ChatScreen) {
            waitingFor = "chat";
            motor.rest();
        } else if (minecraft.screen != null || !minecraft.mouseHandler.isMouseGrabbed()) {
            waitingFor = "menu";
            motor.rest();
            // Escape closes a menu. With no menu but a free cursor it opens the game menu, and closing that takes the
            // cursor: what is left when the game came up in the background
            if (settle > 0 && Screens.closesSafely(minecraft)) InputOut.tapEscape();
        } else {
            waitingFor = null;
            motor.tick();
        }
        if (settle > 0) settle--;
    }

    public static void frame() {
        Minecraft minecraft = Minecraft.getInstance();
        receive(minecraft);
        if (!botHasControl) return;
        if (screens.owns(minecraft)) screens.frame(minecraft);
        else if (waitingFor == null && minecraft.screen == null) motor.frame();
    }

    private static void endTick(Minecraft minecraft) {
        if (minecraft.player == null || minecraft.level == null) {
            sweeps.clear();
            return;
        }
        if (!link.connected()) return;
        // one at a time, so that several cannot add up to a slow tick
        sweeps.entrySet().stream().findFirst().ifPresent(first -> {
            if (!first.getValue().tick()) return;
            sweeps.remove(first.getKey());
            reply(first.getKey(), first.getValue().result());
        });
        JsonObject news = seen.tick(minecraft);
        if (news != null) link.send(news); // before the state, so that Node knows what is there when it gets that
        JsonObject state = Reader.self(minecraft);
        state.addProperty("event", "state");
        state.addProperty("world", seen.world(minecraft));
        state.addProperty("bot", botHasControl);
        state.addProperty("aimed", motor.aimed());
        state.addProperty("strikes", motor.strikes());
        state.addProperty("shots", motor.shots());
        state.add("hurt", hurt.tick(minecraft));
        // every tick, while others in view are told of five times a second
        if (botHasControl && motor.creature() >= 0) state.add("creature", Sight.now().creatureNow(motor.creature()));
        state.add("target", Hands.target(minecraft));
        if (waitingFor != null) state.addProperty("waiting_for", waitingFor);
        if (botHasControl && screens.owns(minecraft)) state.addProperty("screen", true);
        link.sendLatest(state);
    }

    private static void receive(Minecraft minecraft) {
        boolean connected = link.connected();
        if (connected != wasConnected) {
            wasConnected = connected;
            sweeps.clear();
            if (connected) {
                seen.forget();
                JsonObject hello = new JsonObject();
                hello.addProperty("event", "hello");
                hello.addProperty("protocol", PROTOCOL);
                hello.addProperty("player", minecraft.getUser().getName());
                link.send(hello);
            } else {
                dropControl("disconnected");
            }
        }
        for (JsonObject request = link.poll(); request != null; request = link.poll()) {
            int id = request.has("id") ? request.get("id").getAsInt() : -1;
            JsonObject answer;
            try {
                answer = handle(minecraft, id, request);
            } catch (RuntimeException bad) { // a request that does not hold what it should
                answer = error(bad.toString());
            }
            if (answer != null) reply(id, answer);
        }
    }

    private static void reply(int id, JsonObject answer) {
        answer.addProperty("id", id);
        link.send(answer);
    }

    private static JsonObject error(String message) {
        JsonObject answer = new JsonObject();
        answer.addProperty("error", message);
        return answer;
    }

    // ---- what Node can ask ----

    private static JsonObject handle(Minecraft minecraft, int id, JsonObject request) {
        String op = request.get("op").getAsString();
        switch (op) {
            case "say" -> {
                say(request.get("text").getAsString());
                return new JsonObject();
            }
            case "take" -> {
                String refused = takeControl(minecraft, request.get("driver").getAsString(), human(request.getAsJsonObject("human")));
                return refused == null ? new JsonObject() : error(refused);
            }
            case "release" -> {
                dropControl("released");
                return new JsonObject();
            }
            case "ping" -> {
                return null;
            }
            default -> { }
        }
        if (minecraft.player == null || minecraft.level == null) return error("The game is not in a world.");
        switch (op) {
            case "inventory" -> {
                return Reader.inventory(minecraft);
            }
            case "view" -> {
                sweeps.put(id, new Sight.Sweep(Math.clamp(request.get("range").getAsDouble(), 1, 128), seen));
                return null; // answered when the sweep is done
            }
            case "blocks" -> {
                List<BlockPos> positions = new ArrayList<>();
                for (JsonElement element : request.getAsJsonArray("at")) {
                    positions.add(position(element));
                    if (positions.size() > MAX_POSITIONS) return error("Too many positions.");
                }
                JsonObject answer = new JsonObject();
                answer.add("blocks", Sight.now().blocksAt(positions, seen));
                return answer;
            }
            case "dig" -> {
                return Hands.dig(minecraft, position(request.get("at")));
            }
            case "part" -> {
                return Hands.part(minecraft, position(request.get("at")), request.has("side") ? request.get("side").getAsString() : null);
            }
            default -> { }
        }
        if (!botHasControl) return error("The owner has control.");
        switch (op) {
            case "aim" -> {
                if (request.has("entity")) motor.aimAt(orders(request));
                else if (request.has("yaw")) motor.aimAlong(number(request, "yaw"), number(request, "pitch"));
                else motor.aimAt(new Vec3(number(request, "x"), number(request, "y"), number(request, "z")),
                    request.has("room") ? Math.clamp(number(request, "room"), 0.005, 1) : AIM_ROOM);
            }
            case "hold" -> {
                Set<Motor.Key> keys = EnumSet.noneOf(Motor.Key.class);
                for (JsonElement key : request.getAsJsonArray("keys")) {
                    keys.add(Motor.Key.valueOf(key.getAsString().toUpperCase(Locale.ROOT)));
                }
                motor.hold(keys, request.has("on") ? position(request.get("on")) : null);
                String reason = request.has("why") ? plain(request.get("why").getAsString()).trim() : "";
                why = reason.length() > MAX_WHY ? reason.substring(0, MAX_WHY) : reason;
            }
            case "screen" -> {
                return screens.read();
            }
            case "open_screen" -> {
                return screens.open(minecraft, id, request.get("inventory").getAsBoolean());
            }
            case "click" -> {
                return screens.click(minecraft, id, request.get("slot").getAsInt(), request.get("button").getAsString(),
                    request.get("shift").getAsBoolean(), request.get("times").getAsInt());
            }
            case "close_screen" -> {
                return screens.close(minecraft);
            }
            case "select" -> {
                int slot = request.get("slot").getAsInt();
                if (slot < 0 || slot > 8) return error("There is no hotbar slot " + slot + ".");
                if (waitingFor != null) return error("A screen is open.");
                if (!motor.choose(slot)) return error("The game has no key set for hotbar slot " + (slot + 1) + ".");
            }
            default -> {
                return error("Unknown request: " + op);
            }
        }
        return new JsonObject();
    }

    private static Motor.Orders orders(JsonObject request) {
        Set<Integer> spare = ids(request, "spare");
        Set<Integer> known = ids(request, "fair");
        known.addAll(spare);
        known.add(request.get("entity").getAsInt());
        return new Motor.Orders(request.get("entity").getAsInt(), request.has("strike") && request.get("strike").getAsBoolean(),
            request.has("speed") ? Math.clamp(number(request, "speed"), 0, 10) : 0,
            request.has("loaded") && request.get("loaded").getAsBoolean(), spare, known);
    }

    private static Set<Integer> ids(JsonObject request, String name) {
        Set<Integer> ids = new HashSet<>();
        if (request.has(name)) for (JsonElement id : request.getAsJsonArray(name)) ids.add(id.getAsInt());
        return ids;
    }

    private static BlockPos position(JsonElement element) {
        JsonArray at = element.getAsJsonArray();
        return new BlockPos(at.get(0).getAsInt(), at.get(1).getAsInt(), at.get(2).getAsInt());
    }

    private static double number(JsonObject request, String name) {
        double value = request.get(name).getAsDouble();
        if (!Double.isFinite(value)) throw new IllegalArgumentException(name + " is not a number");
        return value;
    }

    // ---- the owner's side ----

    /** Shows a line in the owner's chat window. Nobody else gets it. */
    private static void say(String text) {
        Minecraft.getInstance().gui.getChat().addClientSystemMessage(Component.literal(plain(text)));
    }

    private static String plain(String text) {
        return text.replace("\u00a7", "").replaceAll("\\p{Cntrl}+", " ");
    }

    /** What the owner wrote after /bot. */
    private static int command(String text) {
        if (text.isEmpty()) {
            say("[bot] /bot <message> talks to the bot, /bot stop stops it, /bot resume lets it carry on.");
        } else if (text.equals("stop")) {
            stopBot("command");
            say(link.connected() ? "[bot] Stopped. /bot resume lets it carry on." : "[bot] mindcraft is not connected.");
        } else if (!link.connected()) {
            say("[bot] mindcraft is not connected, so nobody read that. Start it with: node main.js");
        } else {
            JsonObject event = new JsonObject();
            if (text.equals("resume")) {
                event.addProperty("event", "resume");
            } else {
                say("[you to bot] " + text);
                event.addProperty("event", "message");
                event.addProperty("text", text);
            }
            link.send(event);
        }
        return 1;
    }

    private static void stopBot(String by) {
        dropControl(by);
        JsonObject event = new JsonObject();
        event.addProperty("event", "stop");
        link.send(event);
    }

    /** What the label says, or an empty text when there is none. */
    public static String labelText() {
        if (!link.connected()) return "";
        if (!botHasControl) return "You have control | sight";
        if (!why.isEmpty() && waitingFor == null) return why + " | sight";
        return driver + (waitingFor != null ? " waits: " + waitingFor + " open" : " has control") + " | sight";
    }

    private static void label(GuiGraphicsExtractor graphics) {
        String text = labelText();
        if (text.isEmpty()) return;
        int color = !botHasControl ? 0xFFC0C0C0 : waitingFor != null ? 0xFFFFD75F : 0xFF7FE07F;
        Minecraft minecraft = Minecraft.getInstance();
        graphics.fill(2, 2, 8 + minecraft.font.width(text), 14, 0x90000000);
        graphics.text(minecraft.font, text, 5, 4, color);
    }
}
