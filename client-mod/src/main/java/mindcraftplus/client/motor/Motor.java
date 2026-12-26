package mindcraftplus.client.motor;

import java.util.ArrayDeque;
import java.util.Collection;
import java.util.Deque;
import java.util.EnumMap;
import java.util.EnumSet;
import java.util.List;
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
        record Around() implements Aim {}
        record Creature(Orders orders) implements Aim {}
    }

    /**
     * What the hands do in one tick: the keys that are down in it, and the pixels the mouse moves before it.
     */
    public record Step(Set<Key> keys, int right, int down) {}

    /**
     * What to do with a creature the view stays on.
     * @param strike to click whenever the crosshair is on it and the weapon is ready
     * @param speed of the arrow, in blocks per tick, to aim where the two meet and let go of the bow there. 0 for no shooting
     * @param loaded whether it is a loaded crossbow, which a click shoots
     * @param spare creatures that must not be hit: a sweep of the sword reaches those beside this one, and an arrow those in its way
     * @param known these, those that may be hit, and the creature itself. A sweep must not reach anybody else, seen or not
     */
    public record Orders(int id, boolean strike, double speed, boolean loaded, Set<Integer> spare, Set<Integer> known) {}

    private static final int MOVE_NANOS = 20_000_000; // the mouse has done its part of a step this long after the tick before
    private static final double ALONG = 1; // degrees a direction may be off
    private static final int LOST = 10; // ticks a creature that is out of sight is still aimed at where it was
    private static final double CHARGED = 0.95; // of the weapon. A hit before that does little
    private static final double SWEEP = 1.4; // blocks around it that a sword reaches too, with some room
    private static final double LANDS = 0.55; // blocks over the ground under which a blow falls out of a jump
    private static final double LOOKS = 0.5; // blocks over the ground from where it looks in a jump: there the blow falls
    private static final int THROWN = 16; // ticks after a blow in which the enemy may be in the air for it
    private static final double SOON_CHARGED = 0.75; // of the weapon, from where the view gets ready
    private static final int RED = 7; // ticks after a blow. For 10 another does nothing
    private static final double HOP = 1.4; // blocks a jump goes up at most
    private static final int PATIENCE = 2; // ticks. With more a spider or a slime gets its own blow in first
    private static final double STARE = 12; // degrees kept from the eyes of an enderman
    private static final int DRAWN = 21; // ticks
    private static final double ARROW_ROOM = 1; // blocks between an arrow and what is to be spared
    private static final double PAST = 12; // blocks an arrow that misses flies on
    private static final Set<Key> CARRIED = EnumSet.complementOf(EnumSet.of(Key.ATTACK, Key.USE));

    private final Set<Key> wanted = EnumSet.noneOf(Key.class);
    private Human human;
    private AimCurve curve; // both from when the bot first takes control
    private final LookRound round = new LookRound(new Random());
    private final Leftovers<Key> leftovers = new Leftovers<>();
    private final Spared spared = new Spared();
    private final BowInHand bow = new BowInHand();
    private boolean screenOpens;
    private boolean selected; // a slot was asked for since the last tick
    private Set<BlockPos> on; // the only blocks the mouse buttons are for, or null
    private final AttackHold<BlockPos> attack = new AttackHold<>();
    private Aim aim;
    private boolean aimed;
    private long lastFrame;
    private boolean rested;
    private final Deque<Step> steps = new ArrayDeque<>();
    private int movedRight; // of the first step
    private int movedDown;
    private long lastTick;
    private AABB creature; // where the creature aimed at was seen last
    private Vec3 creatureMoves = Vec3.ZERO; // a tick, as seen from the eye
    private Vec3 creatureWalks = Vec3.ZERO; // a tick, over the ground
    private AABB creatureWas;
    private final Random random = new Random();
    private MiddlePart part = new MiddlePart(0, 0, 0); // of the creature to aim at, until the next blow
    private final Stood stood = new Stood(); // that creature
    private Vec3 eyeWas;
    private List<Vec3> stares = List.of();
    private int unseen;
    private int seen; // for how many ticks on end
    private final Jump jump = new Jump();
    private double toPitch; // what the view is on its way to
    private boolean over; // that is not the middle part, since something is in the way
    private int waited; // ticks a blow that would have hit waited for the view to be on the middle part
    private int sinceClick = 1000;
    private int strikes;
    private int shots;
    private static boolean changing; // of the item in hand. The game does it in its next tick, before it looks at attack

    /**
     * @param on when not null, the mouse buttons are only for these blocks. A block breaks between two messages from Node, and
     *     what is behind it, or an animal that walks into the way, must not be hit. Use is down only while the crosshair is
     *     on one of them, and for attack see AttackHold.
     */
    public void hold(Set<Key> keys, Set<BlockPos> on) {
        forgetSteps();
        this.on = on;
        wanted.clear();
        wanted.addAll(keys);
    }

    /**
     * Adds steps to do one a tick, for when the exact tick matters. The keys of the last one stay down until told otherwise.
     * @param instead whether they take the place of steps still waiting. Who sends one a tick would else stay a tick behind
     *     for good after being late once
     */
    public void play(Collection<Step> more, boolean instead) {
        // the mouse may have gone a part of the first one's way in this tick already. The one that takes its place goes on from
        // there: forgotten, that part was gone twice, and the view turned too far whenever an answer came late in a tick
        if (instead) steps.clear();
        on = null;
        aim = null;
        aimed = false;
        steps.addAll(more);
    }

    private void forgetSteps() {
        steps.clear();
        movedRight = movedDown = 0;
    }

    /** @param room how far from the point, in blocks, is still on what is aimed at */
    public void aimAt(Vec3 point, double room) {
        forgetSteps();
        aim = new Aim.At(point, room);
        aimed = false;
    }

    public void aimAlong(double yaw, double pitch) {
        forgetSteps();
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

    /** Stays on a creature while it is seen, and hits or shoots it as ordered. */
    public void aimAt(Orders orders) {
        if (!(aim instanceof Aim.Creature before) || before.orders.id != orders.id) {
            creature = creatureWas = null;
            creatureMoves = creatureWalks = Vec3.ZERO;
            unseen = seen = 0;
            part = MiddlePart.any(random);
            stood.forget();
            waited = 0;
            over = false;
        }
        forgetSteps();
        aim = new Aim.Creature(orders);
        aimed = false;
        if (creature == null) follow(orders);
    }

    /** The creature it stays on, or -1. */
    public int creature() {
        return aim instanceof Aim.Creature at ? at.orders.id : -1;
    }

    /** How often it has clicked on a creature. */
    public int strikes() {
        return strikes;
    }

    /** How often it has let go of a bow. */
    public int shots() {
        return shots;
    }

    /** Whether the view is on what was last aimed at, or has come to rest after looking round. */
    public boolean aimed() {
        return aimed;
    }

    /** The bot begins to play. */
    public void start(Human human) {
        this.human = human;
        curve = new AimCurve(random, human);
        stop(); // also lets go of what the owner was holding
        leftovers.clear();
    }

    /** Lets go of everything and forgets what was asked. */
    public void stop() {
        stop(OwnSlot.NONE);
    }

    /** @param own what the owner did to the hotbar with what stopped it */
    public void stop(OwnSlot own) {
        LocalPlayer player = Minecraft.getInstance().player;
        if (bow.stop(player != null && Hands.drawsBow(player), own, slot(player))) putBowAway(player);
        screenOpens = false;
        spared.forget();
        leftovers.add(EnumSet.allOf(Key.class)); // whatever it held of these at some time. The owner's own are taken out
        wanted.clear();
        on = null;
        aim = null;
        aimed = false;
        round.stop();
        attack.comesUp();
        rest();
    }

    /** The owner presses a key that opens chat. The game then lets go of every key, in the tick that comes now. */
    public void screenOpens() {
        screenOpens = true;
    }

    /** Lets go of everything, but remembers what was asked, for when the owner closes chat. */
    public void rest() {
        if (!steps.isEmpty()) {
            // the rest of them was meant for where the player would have been
            forgetSteps();
            wanted.clear();
        }
        if (curve != null) curve.stop();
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
        LocalPlayer player = minecraft.player;
        if (bow.idle(player != null && Hands.drawsBow(player), !listening, slot(player))) putBowAway(player);
        for (Key key : leftovers.tick(down, listening)) match(keys.get(key), false, toggles(minecraft.options, key));
    }

    /** The owner pressed a key while they have control. */
    public void owned(Predicate<KeyMapping> isEventKey) {
        mappings(Minecraft.getInstance().options).forEach((key, mapping) -> {
            if (isEventKey.test(mapping)) leftovers.owned(key);
        });
    }

    public void tick() {
        lastTick = System.nanoTime();
        Step step = steps.peek();
        if (step != null) {
            moveMouse(step, 1); // what no frame came for in time
            steps.remove();
            wanted.clear();
            wanted.addAll(step.keys);
        }
        movedRight = movedDown = 0;
        Set<Key> now = EnumSet.copyOf(CARRIED);
        now.retainAll(wanted);
        jump.tick(Minecraft.getInstance().player.getY(), Minecraft.getInstance().player.onGround(), Minecraft.getInstance().options.keyJump.isDown());
        // after a screen the game ignores attack until it has seen the button up for a tick
        Minecraft minecraft = Minecraft.getInstance();
        LocalPlayer player = minecraft.player;
        boolean pause = rested || screenOpens;
        boolean buttons_up = pause || bow.isAway();
        rested = screenOpens = false;
        BlockPos target = Hands.targetBlock(minecraft);
        // a click shoots a loaded crossbow, and only the one below looks who is there. On a block the button does something else
        if (!buttons_up && wanted.contains(Key.USE) && (on == null ? !Hands.holdsLoadedCrossbow(player) : on.contains(target))) now.add(Key.USE);
        boolean strike = false;
        boolean shoot = false;
        boolean let_go = false;
        sinceClick++;
        if (aim instanceof Aim.Creature at) {
            follow(at.orders);
            Sight sight = Sight.now();
            spared.tick(at.orders.spare, sight::creature);
            strike = !buttons_up && at.orders.strike && canStrike(at.orders);
            if (!buttons_up && at.orders.loaded && canShoot(at.orders)) {
                Orders one = at.orders;
                aim = new Aim.Creature(new Orders(one.id, one.strike, one.speed, false, one.spare, one.known)); // once
                shoot = true;
            } else if (!buttons_up && at.orders.speed > 0 && now.contains(Key.USE) && canShoot(at.orders)) {
                wanted.remove(Key.USE); // until asked for again
                now.remove(Key.USE);
                shots++;
                let_go = true;
            }
        }
        // before the keys: the button must not come up with the bow in hand unless the arrow was let go on purpose
        switch (bow.tick(Hands.drawsBow(player), pause, now.contains(Key.USE) || let_go, selected, player.getInventory().getSelectedSlot())) {
            case PUT_AWAY -> putBowAway(player);
            case TAKE_BACK -> select(bow.takeBack());
            default -> { }
        }
        selected = false;
        // on a creature the button is not held but clicked. In a fight that begins while it digs it lets go of the block first
        if (buttons_up || aim instanceof Aim.Creature || !wanted.contains(Key.ATTACK)) attack.comesUp();
        else if (on == null || mayAttack(minecraft, target)) now.add(Key.ATTACK);
        changing = false;
        matchKeys(now);
        Options options = Minecraft.getInstance().options;
        if (strike && click(options.keyAttack)) {
            strikes++;
            part = MiddlePart.any(random);
            waited = 0;
            sinceClick = 0;
        }
        if (shoot && click(options.keyUse)) {
            shots++;
            sinceClick = 0;
        }
    }

    /** Moves the mouse until this part of a step's way is done. */
    private void moveMouse(Step step, double part) {
        int right = (int) (step.right * part) - movedRight;
        int down = (int) (step.down * part) - movedDown;
        if (right == 0 && down == 0) return;
        movedRight += right;
        movedDown += down;
        Options options = Minecraft.getInstance().options;
        InputOut.moveMouse(options.invertMouseX().get() ? -right : right, options.invertMouseY().get() ? -down : down);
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

    /** Both in one tick, which the game takes for one click. */
    private static boolean click(KeyMapping key) {
        if (!InputOut.isBound(key)) return false;
        InputOut.press(key);
        InputOut.release(key);
        return true;
    }

    /** Keeps where the creature aimed at is, while it is seen, and how it moves. */
    private void follow(Orders orders) {
        LocalPlayer player = Minecraft.getInstance().player;
        if (player == null) return;
        Sight sight = Sight.now();
        stares = sight.stares();
        AABB now = sight.creature(orders.id);
        if (now == null) {
            creatureWas = null;
            stood.forget();
            creatureMoves = creatureWalks = Vec3.ZERO;
            seen = 0;
            if (++unseen > LOST) aim = null;
            return;
        }
        Vec3 eye = player.getEyePosition();
        if (creatureWas != null) {
            Vec3 walked = now.getCenter().subtract(creatureWas.getCenter());
            // part of the old, since the game moves creatures in uneven steps
            creatureMoves = creatureMoves.add(walked.subtract(eye.subtract(eyeWas))).scale(0.5);
            creatureWalks = creatureWalks.scale(0.7).add(walked.scale(0.3));
        }
        creatureWas = creature = now;
        stood.tick(now.minY);
        eyeWas = eye;
        unseen = 0;
        seen++;
    }

    private static Vec3 view(LocalPlayer player) {
        double yaw = Math.toRadians(player.getYRot());
        double pitch = Math.toRadians(player.getXRot());
        return new Vec3(-Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    }

    /**
     * Whether a click now hits this creature: the weapon is ready, and the view is well inside it, within reach and with
     * nothing before it. The game looks for itself, from the same places, right before it takes the click. What it has under
     * the crosshair until then is of the last picture, in which a creature that comes past is still a part of a tick behind.
     */
    private boolean canStrike(Orders orders) {
        LocalPlayer player = Minecraft.getInstance().player;
        // nobody clicks on what came into view just now, or faster than a finger goes
        if (seen < human.reactionTicks() || sinceClick < human.clickTicks()) return false;
        // with a shield up, or a bow drawn, the game throws the click away
        if (unseen > 0 || creature == null || player.isUsingItem()) return false;
        double charge = player.getAttackStrengthScale(0);
        boolean beside = beside(orders);
        if (charge < CHARGED) return false;
        Sight sight = Sight.now();
        if (sight.stillHurt(orders.id)) return false;
        Vec3 eye = player.getEyePosition();
        Vec3 on = Heights.hit(creature, eye, view(player), player.entityInteractionRange()).filter(point -> sight.first(orders.id, point)).orElse(null);
        if (on == null) return false;
        boolean air = !player.onGround() && !player.isInWater() && !player.onClimbable();
        // Out of a jump the blow comes late on the way down: that does half as much again, and the view need not go up and down with the jump. With one to spare beside it
        // any tick of the way down will do, and the one in which the head meets a ceiling, since a sword has no sweep in the air
        if (air && jump.own() && (beside ? !jump.falls() && !jump.stopped() : !jump.falls() || player.getY() > jump.ground() + LANDS)) return false;
        boolean free = !player.onGround() && !jump.lands(sight.floor(player.getBoundingBox()));
        if (beside) return free;
        if (free && jump.falls()) return true; // one tick later it is no longer a critical
        // one that runs in is under the crosshair before the view is where it goes. Nobody hits that early, but nobody waits for long either
        // one that the last blow threw up comes down to where the view waits for it
        return MiddlePart.isOn(creature, on) || !isThrown() && Math.abs(player.getXRot() - toPitch) <= ALONG || ++waited > PATIENCE;
    }

    /** Whether the last blow has the creature in the air. */
    private boolean isThrown() {
        double up = creature.minY - stood.height(creature.minY);
        return sinceClick < THROWN && up > 0.05 && up < HOP;
    }

    /** Whether a sweep would reach one to spare, or somebody of whom Node said nothing. */
    private boolean beside(Orders orders) {
        if (!Hands.sweeps(Minecraft.getInstance().player)) return false;
        AABB space = creature.inflate(SWEEP, 0.5, SWEEP);
        return spared.boxes(orders.spare).stream().anyMatch(space::intersects) || Sight.now().bystander(creature, orders.known);
    }

    /** Whether an arrow let go of now flies free and hits the creature where it will be then, with nothing to spare near its way. */
    private boolean canShoot(Orders orders) {
        LocalPlayer player = Minecraft.getInstance().player;
        if (seen < human.reactionTicks() || unseen > 0 || creature == null || !orders.loaded && (!player.isUsingItem() || player.getTicksUsingItem() < DRAWN)) return false;
        Sight sight = Sight.now();
        List<AABB> avoid = spared.boxes(orders.spare).stream().map(box -> box.inflate(ARROW_ROOM)).toList();
        Vec3 from = player.getEyePosition().subtract(0, 0.1, 0);
        double flat = Math.hypot(creature.getCenter().x - from.x, creature.getCenter().z - from.z);
        Vec3 moves = view(player).scale(orders.speed);
        boolean hits = false;
        for (int tick = 0; tick < 100 && !(hits && Math.hypot(from.x - player.getX(), from.z - player.getZ()) > flat + PAST); tick++) {
            Vec3 to = from.add(moves);
            Vec3 start = from;
            if (!hits) hits = creature.move(creatureWalks.x * (tick + 1), 0, creatureWalks.z * (tick + 1)).clip(start, to).isPresent();
            for (AABB box : avoid) if (box.contains(start) || box.clip(start, to).isPresent()) return false;
            if (!sight.flies(start, to)) return hits;
            from = to;
            moves = moves.scale(0.99).subtract(0, 0.05, 0);
        }
        return hits;
    }

    private static int slot(LocalPlayer player) {
        return player == null ? 0 : player.getInventory().getSelectedSlot();
    }

    /** Whether a physical event is the key of a slot that is not in hand. */
    public static boolean takesSlot(Predicate<KeyMapping> isEventKey) {
        KeyMapping[] slots = Minecraft.getInstance().options.keyHotbarSlots;
        LocalPlayer player = Minecraft.getInstance().player;
        for (int i = 0; i < slots.length; i++) if (player != null && i != slot(player) && isEventKey.test(slots[i])) return true;
        return false;
    }

    /** With another thing in hand the arrow goes back. */
    private static void putBowAway(LocalPlayer player) {
        int slot = player.getInventory().getSelectedSlot();
        select(slot == 8 ? 7 : slot + 1);
    }

    /** Node asks for a slot of the hotbar. @return whether there is a key for it */
    public boolean choose(int slot) {
        boolean done = select(slot);
        selected |= done; // or the bow would be taken to be away
        return done;
    }

    /** Selects a slot of the hotbar with its key. */
    private static boolean select(int slot) {
        boolean done = click(Minecraft.getInstance().options.keyHotbarSlots[slot]);
        changing |= done;
        return done;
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

    /** How far the view turns for a pixel of the mouse, by the owner's settings. */
    public static double degreesPerPixel(Options options) {
        double sensitivity = options.sensitivity().get() * 0.6 + 0.2;
        return sensitivity * sensitivity * sensitivity * 8 * 0.15;
    }

    /** Moves the mouse for one frame. */
    public void frame() {
        long now = System.nanoTime();
        Step step = steps.peek();
        if (step != null) moveMouse(step, Math.min(1, (now - lastTick) / (double) MOVE_NANOS));
        double seconds = lastFrame == 0 ? 0 : (now - lastFrame) / 1e9;
        lastFrame = now;
        Minecraft minecraft = Minecraft.getInstance();
        LocalPlayer player = minecraft.player;
        if (aim == null || player == null || seconds == 0) return;

        Options options = minecraft.options;
        double degreesPerPixel = degreesPerPixel(options);
        double yaw;
        double pitch;
        double size;
        switch (aim) {
            case Aim.Around around -> {
                if (round.moves()) move(options, round.frame(player.getYRot(), player.getXRot(), seconds, degreesPerPixel));
                aimed = !round.moves();
                return;
            }
            case Aim.Creature at -> {
                if (creature == null) return;
                double[] to = at.orders.speed > 0 ? ahead(player, at.orders.speed) : onBody(player);
                yaw = to[0];
                pitch = to[1];
                size = to[2];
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

    /** Where to look to have the view on the middle part of its body: {yaw, pitch, size}. It stays as it is while it is on that. */
    private double[] onBody(LocalPlayer player) {
        Vec3 eyes = player.getEyePosition();
        // in a jump it looks from about where the blow will fall, or the head would nod with every jump
        double above = player.getY() - jump.ground();
        boolean air = !player.onGround() && above > 0 && above < HOP;
        boolean jumps = air && jump.own();
        boolean ready = player.getAttackStrengthScale(0) >= SOON_CHARGED && sinceClick >= RED;
        // nor does it go along when a blow throws the player up, until it is time to hit back
        double hop = jumps ? Math.max(0, above - LOOKS) : air && !ready ? above : 0;
        Vec3 eye = eyes.subtract(0, hop, 0);
        double reach = player.entityInteractionRange();
        boolean near = Heights.near(creature, eye, reach);
        // sideways as far ahead as this turn is behind
        Vec3 now = creature.getCenter();
        double from = Heights.yaw(eye, now, player.getYRot());
        double ahead = Heights.yaw(eye, now.add(creatureMoves.scale(curve.lag() * 20)), from);
        double yaw = part.yaw(creature, eye, ahead, player.getYRot());
        double aside = from + AimCurve.wrap(yaw - ahead); // as if it stood still
        // a blow throws it back and up, and it comes again. The view follows that only when the next blow is due
        boolean due = ready && !isThrown() && (!jumps || jump.falls() && above < LANDS);
        boolean waits = !near || !due;
        // up and down by where it is now: one that is knocked back and charges again would have the head nod
        double[] body = Heights.of(creature, eye, aside, 0.3, 0.85);
        double pitch = jumps && !isThrown() ? part.falling(creature, eyes.y - above + LOOKS, Heights.front(creature, eye, aside), player.getXRot())
            : part.pitch(creature, eye, aside, stood.height(creature.minY), player.getXRot(), waits);
        Predicate<Vec3> away = way -> stares.stream().noneMatch(stare -> stare.subtract(eye).normalize().dot(way) > Math.cos(Math.toRadians(STARE)));
        if (!away.test(Heights.way(aside, pitch))) pitch = body[1];
        // over the fence it stands behind, and not into it
        if (near && waits && over) pitch = player.getXRot();
        if (!waits) {
            Sight sight = Sight.now();
            double[] whole = Heights.whole(creature, eye, aside);
            double top = Math.min(whole[0], pitch);
            double bottom = Math.max(whole[1], pitch);
            // as canStrike has it: the boat that one sits in is in the way too
            Predicate<Vec3> open = aim instanceof Aim.Creature at ? point -> sight.first(at.orders.id, point) : sight::open;
            double there = Heights.onto(creature, eye, aside, pitch, top, bottom, reach, open, away);
            if (!Heights.hits(creature, eye, aside, there, reach, open, away)) {
                // a post before the one side of it
                there = Heights.onto(creature, eye, from, pitch, top, bottom, reach, open, away);
                if (Heights.hits(creature, eye, from, there, reach, open, away)) yaw = ahead;
            }
            over = Math.abs(there - pitch) > ALONG;
            pitch = there;
        }
        toPitch = pitch;
        return new double[] {yaw, pitch, MiddlePart.size(creature, eye, near)};
    }

    /** Where to look for an arrow to meet it: {yaw, pitch, size}. */
    private double[] ahead(LocalPlayer player, double speed) {
        Vec3 from = player.getEyePosition().subtract(0, 0.1, 0);
        Vec3 to = creature.getCenter();
        Flight.Shot shot = null;
        for (int i = 0; i < 3; i++) { // it has moved on by the time the arrow is there
            shot = Flight.aim(speed, Math.max(Math.hypot(to.x - from.x, to.z - from.z), 0.5), to.y - from.y);
            if (shot == null) return onBody(player);
            Vec3 center = creature.getCenter();
            double ticks = shot.ticks() + curve.lag() * 20;
            to = new Vec3(center.x + creatureWalks.x * ticks, center.y, center.z + creatureWalks.z * ticks);
        }
        double flat = Math.hypot(to.x - from.x, to.z - from.z);
        return new double[] {Math.toDegrees(Math.atan2(from.x - to.x, to.z - from.z)), shot.pitch(), Math.toDegrees(Math.atan2(creature.getXsize() / 4, flat))};
    }
}
