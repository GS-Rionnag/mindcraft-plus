package mindcraftplus.client.motor;

import java.util.EnumMap;
import java.util.EnumSet;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.function.Predicate;
import mindcraftplus.client.input.InputOut;
import mindcraftplus.client.reader.Hands;
import mindcraftplus.client.reader.Sight;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.Options;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.core.BlockPos;
import net.minecraft.world.phys.AABB;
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
        /**
         * @param strike to click once when the crosshair is on it. Being part of the aim, it is gone with the aim
         * @param from the part of its body to aim at: from and to are heights, and all are parts of its hitbox. See HitPoint
         */
        record Creature(int id, boolean strike, double from, double to, double width) implements Aim {
            Creature quiet() {
                return new Creature(id, false, from, to, width);
            }
        }
    }

    private static final double ALONG = 1; // degrees a direction may be off
    private static final int LOST = 10; // ticks a creature that is out of sight is still aimed at where it was
    private static final double CHARGED = 0.95; // of the weapon. A hit before that does little
    private static final double INSIDE = 0.05; // blocks within the edge of a creature, for a click to count
    // blocks beside, and over or under, the part of a creature that is aimed at, for a click to come. At a run the view gets to it a
    // little late, and with less beside it 2 of 12 blows never came
    private static final double BESIDE = 0.1;
    private static final double OVER = 0.05;
    private static final double SHORT = 0.1; // blocks within reach
    private static final double TICK_NANOS = 50e6;
    private static final Set<Key> CARRIED = EnumSet.complementOf(EnumSet.of(Key.ATTACK, Key.USE));

    private final Set<Key> wanted = EnumSet.noneOf(Key.class);
    private final AimCurve curve = new AimCurve(new Random());
    private final Leftovers<Key> leftovers = new Leftovers<>();
    private BlockPos on; // the only block the mouse buttons are for, or null
    private Aim aim;
    private boolean aimed;
    private long lastFrame;
    private boolean rested;
    private AABB creature; // where the creature aimed at was seen last
    private Vec3 creatureMoves = Vec3.ZERO; // a tick, as seen from the eye
    private Vec3 creatureWas;
    private long creatureAt; // when, in nanoseconds
    private int unseen;
    private int strikes;

    /**
     * @param on when not null, the mouse buttons are down only while the crosshair is on this block. A block breaks between
     *     two messages from Node, and what is behind it, or an animal that walks into the way, must not be hit.
     */
    public void hold(Set<Key> keys, BlockPos on) {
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

    /**
     * Goes to the middle part of a creature by the shortest way and stays on that while it is seen.
     * @param strike to click once, when the crosshair is on it and the weapon is ready
     * @param from and to and width, as HitPoint.part has them
     */
    public void aimAtCreature(int id, boolean strike, double from, double to, double width) {
        if (!(aim instanceof Aim.Creature before) || before.id != id) {
            creature = null;
            creatureWas = null;
            creatureMoves = Vec3.ZERO;
            unseen = 0;
        }
        aim = new Aim.Creature(id, strike, from, to, width);
        aimed = false;
        follow();
    }

    /** How often it has clicked on a creature. */
    public int strikes() {
        return strikes;
    }

    /** Whether the view is on what was last aimed at. */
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
        rest();
    }

    /** Lets go of everything, but remembers what was asked, for when the owner closes chat. */
    public void rest() {
        if (aim instanceof Aim.Creature at) aim = at.quiet(); // a click must not come after a screen
        curve.stop();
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
        Set<Key> now = wanted;
        // after a screen the game ignores attack until it has seen the button up for a tick
        boolean buttons_up = rested;
        rested = false;
        if (buttons_up || on != null && !on.equals(Hands.targetBlock(Minecraft.getInstance()))) {
            now = EnumSet.copyOf(CARRIED);
            now.retainAll(wanted);
        }
        follow();
        if (!buttons_up && aim instanceof Aim.Creature at && at.strike && canStrike(at)) {
            now = EnumSet.copyOf(CARRIED);
            now.retainAll(wanted);
            now.add(Key.ATTACK); // up again in the next tick
            aim = at.quiet();
            strikes++;
        }
        matchKeys(now);
    }

    /** Keeps where the creature aimed at is, while it is seen, and how it moves. */
    private void follow() {
        LocalPlayer player = Minecraft.getInstance().player;
        if (!(aim instanceof Aim.Creature at) || player == null) return;
        AABB now = Sight.now().creature(at.id);
        if (now == null) {
            creatureWas = null;
            creatureMoves = Vec3.ZERO;
            if (++unseen > LOST) aim = null;
            return;
        }
        Vec3 from = now.getCenter().subtract(player.getEyePosition());
        // half of the old, since the game moves creatures in uneven steps
        creatureAt = System.nanoTime();
        if (creatureWas != null) creatureMoves = creatureMoves.add(from.subtract(creatureWas)).scale(0.5);
        creatureWas = from;
        creature = now;
        unseen = 0;
    }

    /**
     * Whether a click now hits this creature: the weapon is ready, and the view is well inside it, within reach and with
     * nothing before it. The game looks for itself, from the same places, right before it takes the click. What it has under
     * the crosshair until then is of the last picture, in which a creature that comes past is still a part of a tick behind.
     */
    private boolean canStrike(Aim.Creature at) {
        Minecraft minecraft = Minecraft.getInstance();
        LocalPlayer player = minecraft.player;
        if (unseen > 0 || creature == null || player.getAttackStrengthScale(0) < CHARGED) return false;
        double yaw = Math.toRadians(player.getYRot());
        double pitch = Math.toRadians(player.getXRot());
        Vec3 eye = player.getEyePosition();
        Vec3 view = new Vec3(-Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
        // on the part it goes for: once over the edge of the hitbox the click would land too, but nobody hits that early
        double[] to = HitPoint.nearest(creature, HitPoint.part(creature, at.from, at.to, at.width), eye, player.getYRot(), player.getXRot());
        double away = Math.sqrt(creature.distanceToSqr(eye));
        if (Math.abs(to[0] - player.getYRot()) > Math.toDegrees(Math.atan2(BESIDE, away))) return false;
        if (Math.abs(to[1] - player.getXRot()) > Math.toDegrees(Math.atan2(OVER, away))) return false;
        return creature.inflate(-INSIDE).clip(eye, eye.add(view.scale(player.entityInteractionRange() - SHORT)))
            .map(point -> Sight.now().first(at.id, point)).orElse(false);
    }

    /** Selects a slot of the hotbar with its key. @return whether there is a key for it */
    public static boolean select(int slot) {
        KeyMapping key = Minecraft.getInstance().options.keyHotbarSlots[slot];
        if (!InputOut.isBound(key)) return false;
        InputOut.press(key);
        InputOut.release(key);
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

        double yaw;
        double pitch;
        double size;
        double yawRate = 0; // how fast what it aims at goes past, in degrees a second
        double pitchRate = 0;
        switch (aim) {
            case Aim.Along along -> {
                yaw = along.yaw;
                pitch = along.pitch;
                size = ALONG;
            }
            case Aim.Creature at -> {
                if (creature == null) return;
                Vec3 eye = player.getEyePosition();
                // where it is by now. The hand goes along as fast as it goes past: a lead for how far the view is behind was
                // right only as long as nothing changed, and wrong when a husk came past close
                double gone = Math.min((now - creatureAt) / TICK_NANOS, 1);
                AABB box = creature.move(creatureMoves.scale(gone));
                AABB part = HitPoint.part(box, at.from, at.to, at.width);
                double[] to = HitPoint.nearest(box, part, eye, player.getYRot(), player.getXRot());
                double[] next = HitPoint.nearest(box.move(creatureMoves), part.move(creatureMoves), eye, to[0], to[1]);
                yaw = to[0];
                pitch = to[1];
                yawRate = (next[0] - to[0]) * 20;
                pitchRate = (next[1] - to[1]) * 20;
                size = Math.toDegrees(Math.atan2(part.getXsize() / 4, Math.sqrt(part.distanceToSqr(eye))));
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
        Options options = minecraft.options;
        double sensitivity = options.sensitivity().get() * 0.6 + 0.2;
        // the game's own formula: pixels times this, times 0.15, are degrees
        double degreesPerPixel = sensitivity * sensitivity * sensitivity * 8 * 0.15;
        int[] move = curve.frame(player.getYRot(), player.getXRot(), yaw, pitch, yawRate, pitchRate, seconds, degreesPerPixel, size);
        int dx = options.invertMouseX().get() ? -move[0] : move[0];
        int dy = options.invertMouseY().get() ? -move[1] : move[1];
        aimed = curve.still();
        if (dx != 0 || dy != 0) InputOut.moveMouse(dx, dy);
    }
}
