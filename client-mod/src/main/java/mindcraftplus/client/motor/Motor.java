package mindcraftplus.client.motor;

import java.util.EnumMap;
import java.util.EnumSet;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.function.Predicate;
import mindcraftplus.client.input.InputOut;
import mindcraftplus.client.reader.Hands;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.Options;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.core.BlockPos;
import net.minecraft.world.phys.Vec3;

/**
 * Carries out what Node asks for: keys to hold and a place to aim at. Node says what it wants once; the motor keeps
 * at it every tick and frame until told otherwise, and only while it is run by MindcraftClient.
 */
public final class Motor {
    public enum Key { FORWARD, BACK, LEFT, RIGHT, JUMP, SNEAK, SPRINT, ATTACK, USE }

    private sealed interface Aim {
        record At(Vec3 point, double room) implements Aim {}
        record Along(double yaw, double pitch) implements Aim {}
        record Around() implements Aim {}
    }

    private static final double ALONG = 1; // degrees a direction may be off
    private static final Set<Key> CARRIED = EnumSet.complementOf(EnumSet.of(Key.ATTACK, Key.USE));

    private final Set<Key> wanted = EnumSet.noneOf(Key.class);
    private final AimCurve curve = new AimCurve(new Random());
    private final LookRound round = new LookRound(new Random());
    private final Leftovers<Key> leftovers = new Leftovers<>();
    private Set<BlockPos> on; // the only blocks the mouse buttons are for, or null
    private final AttackHold<BlockPos> attack = new AttackHold<>();
    private Aim aim;
    private boolean aimed;
    private long lastFrame;
    private boolean rested;
    private static boolean changing; // of the item in hand. The game does it in its next tick, before it looks at attack

    /**
     * @param on when not null, the mouse buttons are only for these blocks. A block breaks between two messages from Node, and
     *     what is behind it, or an animal that walks into the way, must not be hit. Use is down only while the crosshair is
     *     on one of them, and for attack see AttackHold.
     */
    public void hold(Set<Key> keys, Set<BlockPos> on) {
        this.on = on;
        wanted.clear();
        wanted.addAll(keys);
    }

    /** @param room how far from the point, in blocks, is still on what is aimed at */
    public void aimAt(Vec3 point, double room) {
        aim = new Aim.At(point, room);
        aimed = false;
    }

    public void aimAlong(double yaw, double pitch) {
        aim = new Aim.Along(yaw, pitch);
        aimed = false;
    }

    /** Looks round in one movement. What is aimed at during it is turned to out of that movement. */
    public void lookRound(LookRound.Round how) {
        curve.stop();
        round.begin(how);
        aim = new Aim.Around();
        aimed = false;
    }

    /** Whether the head goes round now. */
    public boolean looksRound() {
        return aim instanceof Aim.Around && round.moves();
    }

    /** Whether the view is on what was last aimed at, or has come to rest after looking round. */
    public boolean aimed() {
        return aimed;
    }

    /** The bot begins to play. */
    public void start() {
        stop(); // also lets go of what the owner was holding
        leftovers.clear();
    }

    /** Lets go of everything and forgets what was asked. */
    public void stop() {
        leftovers.add(EnumSet.allOf(Key.class)); // whatever it held of these at some time. The owner's own are taken out
        wanted.clear();
        on = null;
        aim = null;
        aimed = false;
        round.stop();
        attack.comesUp();
        rest();
    }

    /** Lets go of everything, but remembers what was asked, for when the owner closes chat. */
    public void rest() {
        curve.stop();
        round.rest();
        lastFrame = 0;
        rested = true;
        matchKeys(Set.of());
    }

    /** To be called every tick while the owner has control. */
    public void tickIdle() {
        Minecraft minecraft = Minecraft.getInstance();
        Map<Key, KeyMapping> keys = mappings(minecraft.options);
        Set<Key> down = EnumSet.noneOf(Key.class);
        keys.forEach((key, mapping) -> {
            if (mapping.isDown()) down.add(key);
        });
        boolean listening = minecraft.screen == null && minecraft.getOverlay() == null;
        for (Key key : leftovers.tick(down, listening)) match(keys.get(key), false, toggles(minecraft.options, key));
    }

    /** The owner pressed a key while they have control. */
    public void owned(Predicate<KeyMapping> isEventKey) {
        mappings(Minecraft.getInstance().options).forEach((key, mapping) -> {
            if (isEventKey.test(mapping)) leftovers.owned(key);
        });
    }

    public void tick() {
        Set<Key> now = EnumSet.copyOf(CARRIED);
        now.retainAll(wanted);
        // after a screen the game ignores attack until it has seen the button up for a tick
        boolean buttons_up = rested;
        rested = false;
        Minecraft minecraft = Minecraft.getInstance();
        BlockPos target = Hands.targetBlock(minecraft);
        if (!buttons_up && wanted.contains(Key.USE) && (on == null || on.contains(target))) now.add(Key.USE);
        if (buttons_up || !wanted.contains(Key.ATTACK)) attack.comesUp();
        else if (on == null || mayAttack(minecraft, target)) now.add(Key.ATTACK);
        changing = false;
        matchKeys(now);
    }

    private boolean mayAttack(Minecraft minecraft, BlockPos seen) {
        // the game works out the crosshair again before it looks at the button, from where the player is by then
        BlockPos target = Hands.nextTarget(minecraft);
        if (changing) {
            // how fast the next item breaks what is to stay is not known yet, and a crack begins anew
            attack.clear();
            return target == null ? minecraft.options.keyAttack.isDown()
                : on.contains(target) && (minecraft.options.keyAttack.isDown() || target.equals(seen));
        }
        BlockPos before = attack.under();
        return attack.allows(minecraft.options.keyAttack.isDown(), target, on.contains(target), Hands.breakingSpeed(minecraft, target),
            before != null && minecraft.level.getBlockState(before).isAir(), Hands.isCreative(minecraft), seen == null || !seen.equals(target));
    }

    /** Selects a slot of the hotbar with its key. @return whether there is a key for it */
    public static boolean select(int slot) {
        KeyMapping key = Minecraft.getInstance().options.keyHotbarSlots[slot];
        if (!InputOut.isBound(key)) return false;
        InputOut.press(key);
        InputOut.release(key);
        changing = true;
        return true;
    }

    /** Presses and lets go of keys until the game sees exactly these held. */
    private void matchKeys(Set<Key> now) {
        Options options = Minecraft.getInstance().options;
        // the mouse buttons too when nobody asked for them: one the owner was holding when the bot took over must not go on
        // breaking or placing
        for (Map.Entry<Key, KeyMapping> entry : mappings(options).entrySet()) {
            match(entry.getValue(), now.contains(entry.getKey()), toggles(options, entry.getKey()));
        }
    }

    private static boolean toggles(Options options, Key key) {
        return switch (key) {
            case SNEAK -> options.toggleCrouch().get();
            case SPRINT -> options.toggleSprint().get();
            case ATTACK -> options.toggleAttack().get();
            case USE -> options.toggleUse().get();
            default -> false;
        };
    }

    private static void match(KeyMapping mapping, boolean down, boolean toggles) {
        if (mapping.isDown() == down || !InputOut.isBound(mapping)) return;
        if (toggles) {
            InputOut.press(mapping);
            InputOut.release(mapping);
        } else if (down) {
            InputOut.press(mapping);
        } else {
            InputOut.release(mapping);
        }
    }

    private static Map<Key, KeyMapping> mappings(Options options) {
        Map<Key, KeyMapping> map = new EnumMap<>(Key.class);
        map.put(Key.FORWARD, options.keyUp);
        map.put(Key.BACK, options.keyDown);
        map.put(Key.LEFT, options.keyLeft);
        map.put(Key.RIGHT, options.keyRight);
        map.put(Key.JUMP, options.keyJump);
        map.put(Key.SNEAK, options.keyShift);
        map.put(Key.SPRINT, options.keySprint);
        map.put(Key.ATTACK, options.keyAttack);
        map.put(Key.USE, options.keyUse);
        return map;
    }

    /** Whether the bot holds the key that a physical event is about. */
    public boolean holds(Predicate<KeyMapping> isEventKey) {
        Map<Key, KeyMapping> keys = mappings(Minecraft.getInstance().options);
        return wanted.stream().map(keys::get).anyMatch(isEventKey);
    }

    /** Moves the mouse for one frame. */
    public void frame() {
        long now = System.nanoTime();
        double seconds = lastFrame == 0 ? 0 : (now - lastFrame) / 1e9;
        lastFrame = now;
        Minecraft minecraft = Minecraft.getInstance();
        LocalPlayer player = minecraft.player;
        if (aim == null || player == null || seconds == 0) return;

        Options options = minecraft.options;
        double sensitivity = options.sensitivity().get() * 0.6 + 0.2;
        // the game's own formula: pixels times this, times 0.15, are degrees
        double degreesPerPixel = sensitivity * sensitivity * sensitivity * 8 * 0.15;
        double yaw;
        double pitch;
        double size;
        switch (aim) {
            case Aim.Around around -> {
                if (round.moves()) move(options, round.frame(player.getYRot(), player.getXRot(), seconds, degreesPerPixel));
                aimed = !round.moves();
                return;
            }
            case Aim.Along along -> {
                yaw = along.yaw;
                pitch = along.pitch;
                size = ALONG;
            }
            case Aim.At at -> {
                Vec3 eye = player.getEyePosition();
                double dx = at.point.x - eye.x;
                double dy = at.point.y - eye.y;
                double dz = at.point.z - eye.z;
                double flat = Math.sqrt(dx * dx + dz * dz);
                // straight above or below has no direction: keep the one there is
                yaw = flat < 1e-3 ? player.getYRot() : Math.toDegrees(Math.atan2(-dx, dz));
                pitch = Math.toDegrees(-Math.atan2(dy, flat));
                size = Math.toDegrees(Math.atan2(at.room, Math.hypot(dy, flat)));
            }
        }
        pitch = Math.clamp(pitch, -90, 90);
        if (round.moves()) {
            move(options, round.land(player.getYRot(), player.getXRot(), yaw, pitch, seconds, degreesPerPixel));
            return;
        }
        int[] move = curve.frame(player.getYRot(), player.getXRot(), yaw, pitch, seconds, degreesPerPixel, size);
        aimed = curve.still();
        move(options, move);
    }

    private static void move(Options options, int[] move) {
        int dx = options.invertMouseX().get() ? -move[0] : move[0];
        int dy = options.invertMouseY().get() ? -move[1] : move[1];
        if (dx != 0 || dy != 0) InputOut.moveMouse(dx, dy);
    }
}
