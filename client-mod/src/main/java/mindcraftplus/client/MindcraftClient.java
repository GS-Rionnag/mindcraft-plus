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
import mindcraftplus.client.control.Vision;
import mindcraftplus.client.input.InputOut;
import mindcraftplus.client.link.Link;
import mindcraftplus.client.motor.Human;
import mindcraftplus.client.motor.LookRound;
import mindcraftplus.client.motor.Motor;
import mindcraftplus.client.motor.OwnSlot;
import mindcraftplus.client.reader.Everything;
import mindcraftplus.client.reader.Hands;
import mindcraftplus.client.reader.Hurt;
import mindcraftplus.client.reader.Reader;
import mindcraftplus.client.reader.Seen;
import mindcraftplus.client.reader.Sight;
import mindcraftplus.client.reader.Wanted;
import mindcraftplus.client.reader.Work;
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
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.core.BlockPos;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.Identifier;
import net.minecraft.world.phys.Vec3;

/** Puts the parts together: who has control, what Node asks for, and what the owner sees. Runs on the game's thread. */
public final class MindcraftClient implements ClientModInitializer {
    private static final int PROTOCOL = 27;
    private static JsonObject lastState; // as Node was told it
    private static LocalPlayer died; // the one that asked for a new life, until there is a new one
    private static final int PRESS = 1; // as GLFW has it
    private static final double AIM_ROOM = 0.1; // blocks
    private static final int MAX_POSITIONS = 512;
    private static final int MAX_STEPS = 2400; // two minutes
    private static int ticks; // since the game began, to say for which one a step is meant
    private static final int MAX_REGION = 200_000; // blocks
    private static final int MAX_NAME = 24;
    private static final int MAX_WHY = 40;
    // ticks in which Escape may be pressed to get from a menu back into the game when the bot takes over
    private static final int SETTLE_TICKS = 8;

    private static final Link link = new Link();
    private static final Guard guard = new Guard();
    private static final Motor motor = new Motor();
    private static final Screens screens = new Screens(MindcraftClient::reply);
    private static final Map<Integer, Work> looks = new LinkedHashMap<>();
    private static final Set<Integer> botLooks = new HashSet<>(); // those of them that nobody waits for once the bot has no control
    private static Wanted lookedFor;
    private static final Vision vision = new Vision();
    private static final Seen seen = new Seen(vision);
    private static final Hurt hurt = new Hurt();
    private static KeyMapping stopKey;
    private static boolean botHasControl;
    private static String driver = ""; // who plays when the bot has control, for the label
    private static String why = ""; // why the bot has control, when that is not for a driver
    private static boolean wasConnected;
    private static int settle;
    private static String waitingFor;
    private static final Timing timing = new Timing();
    private static boolean toldRules; // that many servers forbid see-all
    private static boolean unlogged; // what is shown right now is not for the game's log file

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
                .then(ClientCommands.literal("see-all").executes(command -> command("see-all")))
                .then(ClientCommands.literal("sight").executes(command -> command("sight")))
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
        // or those of a search that was stopped would hold up the next one
        for (int id : botLooks) if (looks.remove(id) != null) reply(id, error("The owner has control."));
        botLooks.clear();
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
        if (InputOut.emitting()) {
            vision.somethingElse();
            return true;
        }
        Predicate<KeyMapping> isEventKey = mapping -> mapping.matches(event);
        boolean opens_chat = opensChat(isEventKey);
        boolean allowed = allow(guard.key(now(), action, event.key(), event.modifiers(), motor.holds(isEventKey), opens_chat), ownSlot(isEventKey));
        if (allowed && opens_chat && action == Guard.PRESS && botHasControl) motor.screenOpens();
        if (action != Guard.RELEASE && !botHasControl) motor.owned(isEventKey);
        if (action == PRESS && allowed) vision.key(event.key(), Minecraft.getInstance().screen instanceof ChatScreen);
        else vision.somethingElse();
        return allowed;
    }

    public static boolean allowButton(int action, MouseButtonInfo button) {
        vision.somethingElse(); // such as a click on text that holds a command
        if (InputOut.emitting()) return true;
        InputConstants.Key key = InputConstants.Type.MOUSE.getOrCreate(button.button());
        Predicate<KeyMapping> isEventKey = mapping -> KeyMappingHelper.getBoundKeyOf(mapping).equals(key);
        boolean opens_chat = opensChat(isEventKey);
        boolean allowed = allow(guard.button(now(), action, motor.holds(isEventKey), opens_chat), ownSlot(isEventKey));
        if (allowed && opens_chat && action == Guard.PRESS && botHasControl) motor.screenOpens();
        if (action != Guard.RELEASE && !botHasControl) motor.owned(isEventKey);
        return allowed;
    }

    public static void chatClicked() {
        vision.textClicked();
    }

    public static void chatCleared() {
        vision.textCleared();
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
        vision.somethingElse(); // a typed line is worked on within its key press, and never later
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
        vision.somethingElse();
        Minecraft minecraft = Minecraft.getInstance();
        receive(minecraft);
        if (!botHasControl) return;
        if (screens.owns(minecraft)) screens.frame(minecraft);
        else if (waitingFor == null && minecraft.screen == null) motor.frame();
    }

    private static void endTick(Minecraft minecraft) {
        if (minecraft.player == null || minecraft.level == null) {
            for (int id : looks.keySet()) reply(id, error("The game is not in a world."));
            looks.clear();
            botLooks.clear();
            lookedFor = null;
            lastState = null;
            return;
        }
        if (!link.connected()) return;
        long began = System.nanoTime();
        // one at a time, so that several cannot add up to a slow tick
        Map.Entry<Integer, Work> look = looks.isEmpty() ? null : looks.entrySet().iterator().next();
        boolean finished = look != null && look.getValue().tick();
        if (finished) {
            looks.remove(look.getKey());
            botLooks.remove(look.getKey());
        }
        JsonObject news = seen.tick(minecraft, motor.looksRound());
        // before the state and the answer, so that Node knows what is there when it gets those
        if (news != null) link.send(news);
        if (finished) reply(look.getKey(), look.getValue().result());
        JsonObject state = Reader.self(minecraft);
        state.addProperty("event", "state");
        state.addProperty("world", seen.world(minecraft));
        state.addProperty("tick", ++ticks);
        state.addProperty("degrees_per_pixel", Motor.degreesPerPixel(minecraft.options));
        state.addProperty("bot", botHasControl);
        if (minecraft.player == died) state.addProperty("dead", true); // its health may come a tick later than its death
        else died = null;
        state.addProperty("aimed", motor.aimed());
        state.addProperty("half_view", Math.round(Sight.now().halfWidth()));
        state.addProperty("strikes", motor.strikes());
        state.addProperty("shots", motor.shots());
        state.add("hurt", hurt.tick(minecraft));
        // every tick, while others in view are told of five times a second
        if (botHasControl && motor.creature() >= 0) state.add("creature", Sight.now().creatureNow(motor.creature()));
        state.add("target", Hands.target(minecraft));
        if (waitingFor != null) state.addProperty("waiting_for", waitingFor);
        if (botHasControl && screens.owns(minecraft)) state.addProperty("screen", true);
        link.sendLatest(state);
        lastState = state;
        timing.add(System.nanoTime() - began);
    }

    /** The player asks for a new life. With the rule immediate_respawn that comes before a tick has told that they died. */
    public static void asksForLife() {
        LocalPlayer player = Minecraft.getInstance().player;
        if (player == null || lastState == null || !link.connected()) return;
        died = player;
        if (lastState.get("dead").getAsBoolean()) return;
        lastState.addProperty("dead", true);
        lastState.addProperty("x", player.getX());
        lastState.addProperty("y", player.getY());
        lastState.addProperty("z", player.getZ());
        link.send(lastState);
    }

    private static void receive(Minecraft minecraft) {
        boolean connected = link.connected();
        if (connected != wasConnected) {
            wasConnected = connected;
            looks.clear();
            if (connected) {
                seen.forget();
                JsonObject hello = new JsonObject();
                hello.addProperty("event", "hello");
                hello.addProperty("protocol", PROTOCOL);
                hello.addProperty("player", minecraft.getUser().getName());
                hello.addProperty("see_all", vision.seesAll());
                hello.addProperty("vision_id", vision.id());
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
                // what the bot knows from see-all is not for the log, also when it says it just as that is switched off
                say(request.get("text").getAsString(), request.has("unlogged") && request.get("unlogged").getAsBoolean());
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
            // the web page. There is no request for the other way: anything that gets at Node could send it
            case "sight" -> {
                if (switchVision(vision.sight(System.currentTimeMillis()))) say("[bot] Back to sight.");
                return new JsonObject();
            }
            default -> { }
        }
        if (minecraft.player == null || minecraft.level == null) return error("The game is not in a world.");
        switch (op) {
            case "inventory" -> {
                return Reader.inventory(minecraft);
            }
            case "view" -> {
                double range = request.get("range").getAsDouble();
                looks.put(id, vision.seesAll() ? new Everything.Look(Math.clamp(range, 1, 512), names(request), request.has("open") && request.get("open").getAsBoolean(), seen)
                    : new Sight.Sweep(Math.clamp(range, 1, 128), wanted(names(request), Math.clamp(range, 1, 128)), request.has("while_bot"), seen));
                if (botHasControl && request.has("while_bot")) botLooks.add(id);
                return null; // answered when it is done
            }
            case "region" -> {
                if (!vision.seesAll()) return error("Only what is in view can be known.");
                looks.put(id, new Everything.Region(position(request.get("from")), position(request.get("to")), MAX_REGION, seen));
                return null;
            }
            case "blocks" -> {
                List<BlockPos> positions = new ArrayList<>();
                for (JsonElement element : request.getAsJsonArray("at")) {
                    positions.add(position(element));
                    if (positions.size() > MAX_POSITIONS) return error("Too many positions.");
                }
                JsonObject answer = new JsonObject();
                answer.add("blocks", vision.seesAll() ? Everything.blocksAt(positions, seen) : Sight.now().blocksAt(positions, seen));
                return answer;
            }
            case "dig" -> {
                return Hands.dig(minecraft, position(request.get("at")), vision.seesAll());
            }
            case "part" -> {
                return Hands.part(minecraft, position(request.get("at")), request.has("side") ? request.get("side").getAsString() : null);
            }
            default -> { }
        }
        if (!botHasControl) return error("The owner has control.");
        switch (op) {
            case "aim" -> {
                if (request.has("turn")) motor.lookRound(round(request));
                else if (request.has("entity")) motor.aimAt(orders(request));
                else if (request.has("yaw")) motor.aimAlong(number(request, "yaw"), number(request, "pitch"));
                else motor.aimAt(new Vec3(number(request, "x"), number(request, "y"), number(request, "z")),
                    request.has("room") ? Math.clamp(number(request, "room"), 0.005, 1) : AIM_ROOM);
            }
            case "hold" -> {
                Set<BlockPos> on = null;
                if (request.has("on")) {
                    on = new HashSet<>();
                    for (JsonElement at : request.getAsJsonArray("on")) on.add(position(at));
                }
                motor.hold(keys(request), on);
                String reason = request.has("why") ? plain(request.get("why").getAsString()).trim() : "";
                why = reason.length() > MAX_WHY ? reason.substring(0, MAX_WHY) : reason;
            }
            case "play" -> {
                if (waitingFor != null) return error("A screen is open.");
                List<Motor.Step> steps = new ArrayList<>();
                for (JsonElement element : request.getAsJsonArray("steps")) {
                    JsonObject step = element.getAsJsonObject();
                    steps.add(new Motor.Step(keys(step), pixels(step, "right"), pixels(step, "down")));
                    if (steps.size() > MAX_STEPS) return error("Too many steps.");
                }
                // a step for a tick that is over is of no use any more
                int late = request.has("from") ? ticks + 1 - request.get("from").getAsInt() : 0;
                if (late > 0) steps = steps.subList(Math.min(late, steps.size()), steps.size());
                if (late <= 0 || !steps.isEmpty()) motor.play(steps, request.has("instead") && request.get("instead").getAsBoolean());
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
            case "click_offer" -> {
                return screens.clickOffer(minecraft, id, request.get("offer").getAsInt());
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

    /** The names of blocks that are asked for, or null when it is all of them. */
    /** What is looked for, or null. The same one as before when the search goes on. */
    private static Wanted wanted(Set<String> names, double range) {
        if (names == null || names.isEmpty()) lookedFor = null;
        else if (lookedFor == null || !lookedFor.fits(names, range)) lookedFor = new Wanted(names, range);
        return lookedFor;
    }

    private static Set<String> names(JsonObject request) {
        if (!request.has("only")) return null;
        Set<String> names = new HashSet<>();
        for (JsonElement name : request.getAsJsonArray("only")) names.add(name.getAsString());
        return names;
    }

    private static BlockPos position(JsonElement element) {
        JsonArray at = element.getAsJsonArray();
        return new BlockPos(at.get(0).getAsInt(), at.get(1).getAsInt(), at.get(2).getAsInt());
    }

    private static LookRound.Round round(JsonObject request) {
        return new LookRound.Round(Math.clamp(number(request, "turn"), -720, 720), Math.clamp(number(request, "pitch"), -90, 90),
            Math.clamp(number(request, "speed"), 10, 1000), Math.clamp(number(request, "varies"), 0, 0.5), Math.clamp(number(request, "drift"), 0, 20),
            Math.clamp(number(request, "speed_up"), 0.05, 2), Math.clamp(number(request, "slow_down"), 0.1, 2));
    }

    private static Set<Motor.Key> keys(JsonObject request) {
        Set<Motor.Key> keys = EnumSet.noneOf(Motor.Key.class);
        for (JsonElement key : request.getAsJsonArray("keys")) {
            keys.add(Motor.Key.valueOf(key.getAsString().toUpperCase(Locale.ROOT)));
        }
        return keys;
    }

    private static int pixels(JsonObject step, String name) {
        return step.has(name) ? Math.clamp(step.get(name).getAsInt(), -2000, 2000) : 0;
    }

    private static double number(JsonObject request, String name) {
        double value = request.get(name).getAsDouble();
        if (!Double.isFinite(value)) throw new IllegalArgumentException(name + " is not a number");
        return value;
    }

    // ---- the owner's side ----

    /** Shows a line in the owner's chat window. Nobody else gets it. */
    private static void say(String text) {
        say(text, false);
    }

    private static void say(String text, boolean secret) {
        unlogged = secret || vision.seesAll();
        try {
            Minecraft.getInstance().gui.getChat().addClientSystemMessage(Component.literal(plain(text)));
        } finally {
            unlogged = false;
        }
    }

    /** Whether the line that is being shown must not get into the game's log file, where it would outlast see-all. */
    public static boolean unlogged() {
        return unlogged;
    }

    private static String plain(String text) {
        return text.replace("\u00a7", "").replaceAll("\\p{Cntrl}+", " ");
    }

    /** What the owner wrote after /bot. */
    private static int command(String text) {
        if (text.isEmpty()) {
            say("[bot] /bot <message> talks to the bot, /bot stop stops it, /bot resume lets it carry on. "
                + "/bot see-all lets it know everything that is loaded, /bot sight only what you could see.");
        } else if (text.equals("see-all") || text.equals("sight")) {
            vision(text.equals("see-all"));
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

    /** The owner wants the other vision mode. */
    private static void vision(boolean all) {
        long now = System.currentTimeMillis();
        if (!vision.isTyped()) {
            say("[bot] The vision mode was not switched: something you clicked asked for it. Open the chat anew and type /bot " + (all ? "see-all" : "sight") + " yourself if you want it.");
        } else if (!all) {
            say(switchVision(vision.sight(now)) ? "[bot] Back to sight: it knows only what you could see, and nothing of what see-all told it."
                : "[bot] It is in sight already.");
        } else if (!switchVision(vision.seeAll(now) == Vision.Answer.SWITCHED)) {
            say("[bot] It sees all already. /bot sight ends that.");
        } else {
            say("[bot] It sees all now: every block and creature that is loaded, also through walls. /bot sight ends that."
                + (toldRules ? "" : " Many servers forbid this and may ban you for it."));
            toldRules = true;
        }
    }

    /** What has to happen when the mode has changed. @return whether it has */
    private static boolean switchVision(boolean switched) {
        if (!switched) return false;
        // what was begun in the other mode is neither finished nor sent
        looks.clear();
        seen.forget();
        JsonObject event = new JsonObject();
        event.addProperty("event", "vision");
        event.addProperty("see_all", vision.seesAll());
        event.addProperty("vision_id", vision.id());
        link.send(event);
        dropControl("vision");
        return true;
    }

    private static void stopBot(String by) {
        dropControl(by);
        JsonObject event = new JsonObject();
        event.addProperty("event", "stop");
        link.send(event);
    }

    /** What the label says, or an empty text when there is none. */
    public static String labelText() {
        String mode = vision.seesAll() ? " | SEE-ALL" : " | sight";
        // see-all shows for as long as it is on, whoever is there
        if (!link.connected()) return vision.seesAll() ? "mindcraft is not connected" + mode : "";
        if (!botHasControl) return "You have control" + mode;
        if (!why.isEmpty() && waitingFor == null) return why + mode;
        return driver + (waitingFor != null ? " waits: " + waitingFor + " open" : " has control") + mode;
    }

    /** How long the mod took of the ticks since this was last asked. For the test client. */
    public static Timing timing() {
        return timing;
    }

    private static void label(GuiGraphicsExtractor graphics) {
        String text = labelText();
        if (text.isEmpty()) return;
        int color = vision.seesAll() ? 0xFFFF7F50 : !botHasControl ? 0xFFC0C0C0 : waitingFor != null ? 0xFFFFD75F : 0xFF7FE07F;
        Minecraft minecraft = Minecraft.getInstance();
        graphics.fill(2, 2, 8 + minecraft.font.width(text), 14, 0x90000000);
        graphics.text(minecraft.font, text, 5, 4, color);
    }
}
