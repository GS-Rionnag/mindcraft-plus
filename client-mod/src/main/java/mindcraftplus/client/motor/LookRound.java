package mindcraftplus.client.motor;

import java.util.Random;

/**
 * Turns the head round in one movement to look for something, and out of that movement onto what was found. It speeds up
 * once, and its speed then wanders a little, as a hand's does. There is no stop between looking round and turning to a
 * thing: the turn begins with the speed there is, so it runs a little past what is behind it by then and comes back.
 *
 * AimCurve starts every turn from its own spring, whose pull sets in at once. From full speed that would be a jolt, so the
 * landing is a curve with the least jerk instead. Once it is there AimCurve holds the view.
 */
public final class LookRound {
    /**
     * How to go round. All of it comes from Node, where the owner sets it.
     * @param turn degrees to go, to the right when above 0
     * @param pitch the height of the view on the way
     * @param speed degrees a second
     * @param varies how far the speed wanders from that, as a part of it
     * @param drift how far the height wanders, in degrees
     * @param speedUp seconds until it is about as fast as that
     * @param slowDown seconds in which it comes to rest on something. Half of that will do when it would run past otherwise
     */
    public record Round(double turn, double pitch, double speed, double varies, double drift, double speedUp, double slowDown) {}

    private static final double STEP = 0.004;
    private static final double MAX_FRAME = 0.1;
    private static final double LANDED = 0.03; // seconds before the end, when what is left is less than a pixel or two
    private static final double HEIGHT_STIFFNESS = 6;
    private static final double HEIGHT_LAG = 0.04;
    private static final double BACK_SPEED = 600; // what is behind gets a second more for so many degrees
    private static final double PEAK = 1.875; // the top speed of a turn with the least jerk, as a part of its mean speed
    private static final double RUN_ON = 0.42; // it goes this part of its speed times the time it takes to come to rest, without turning back
    private static final double HARDEST = 0.52; // the part of the time to slow down that will do. A little over the half land() goes down to
    private static final double STANDS = 1; // degrees a second
    private static final double MOVED_ON = 0.5; // degrees. A target that jumps further than this gets time of its own

    private final Random random;
    private final double[] phases = new double[4];
    private Round round;
    private double time;
    private double turned;
    private double lastYaw = Double.NaN;
    private double yawSpeed;
    private double yawPull; // degrees a second, each second
    private double pitchSpeed;
    private double pitchPull;
    private double yawRest; // the part of a pixel not moved yet
    private double pitchRest;
    private double left; // seconds until it has landed, 0 while it goes round
    private double landsYaw;
    private double landsPitch;

    public LookRound(Random random) {
        this.random = random;
    }

    /** Goes round from here. When it does already, it goes on from the speed it has. */
    public void begin(Round how) {
        round = how;
        time = turned = left = 0;
        lastYaw = Double.NaN;
        for (int i = 0; i < phases.length; i++) phases[i] = random.nextDouble() * 2 * Math.PI;
    }

    /** Whether the head is moved by this, and not by AimCurve. */
    public boolean moves() {
        return round != null;
    }

    /** Stands still, but still has the rest of the way to go. */
    public void rest() {
        yawSpeed = yawPull = pitchSpeed = pitchPull = yawRest = pitchRest = 0;
        lastYaw = Double.NaN;
        if (left > 0) round = null; // AimCurve can do what is left of a landing
    }

    public void stop() {
        rest();
        round = null;
        left = 0;
    }

    /** The mouse movement for one frame while it goes round, in pixels: {right, down}. */
    public int[] frame(double yaw, double pitch, double seconds, double degreesPerPixel) {
        if (!Double.isNaN(lastYaw)) turned += AimCurve.wrap(yaw - lastYaw);
        lastYaw = yaw;
        double way = Math.signum(round.turn);
        double toGo = way * (round.turn - turned);
        double turnYaw = 0;
        double turnPitch = 0;
        double quick = 4 / round.speedUp;
        double rest = Math.min(seconds, MAX_FRAME);
        for (; rest > 0; rest -= STEP) {
            // it needs this much to come to rest without running past
            if (left > 0 || toGo - way * turnYaw <= Math.abs(yawSpeed) * round.slowDown / 2) break;
            double dt = Math.min(STEP, rest);
            time += dt;
            double speed = way * round.speed * (1 + round.varies * wander(0, 5.1, 8.7));
            yawPull += (quick * quick * (speed - yawSpeed) - 2 * quick * yawPull) * dt;
            yawSpeed += yawPull * dt;
            turnYaw += yawSpeed * dt;
            double height = Math.clamp(round.pitch + round.drift * wander(2, 1.9, 3.3), -90, 90);
            double pull = HEIGHT_STIFFNESS * HEIGHT_STIFFNESS * (height - pitch - turnPitch) - 2 * HEIGHT_STIFFNESS * pitchSpeed;
            pitchPull += (pull - pitchPull) * dt / HEIGHT_LAG;
            pitchSpeed += pitchPull * dt;
            turnPitch += pitchSpeed * dt;
        }
        yawRest += turnYaw / degreesPerPixel;
        pitchRest += turnPitch / degreesPerPixel;
        // within a frame, or one that takes long would carry it past the end
        if (rest > 0) return land(yaw + turnYaw, pitch + turnPitch, yaw + way * toGo, round.pitch, rest, degreesPerPixel);
        return pixels(0, 0, degreesPerPixel);
    }

    /**
     * Where to come to rest so that a thing lies beside the middle of the view, on the side the head turns to, without turning
     * back: people look ahead to that side. It stops as soon as it can when it is late for that. Only when the thing would lie
     * too far past the middle then does it turn back.
     * @param thing its yaw
     * @param ahead degrees from the middle to that side
     * @param most degrees it may lie past the middle on the other side
     */
    public double beside(double yaw, double thing, double ahead, double most) {
        double off = AimCurve.wrap(thing - yaw);
        double way = Math.abs(yawSpeed) > STANDS ? Math.signum(yawSpeed) : Math.signum(off);
        double least = round == null ? 0 : RUN_ON * Math.abs(yawSpeed) * HARDEST * round.slowDown;
        return yaw + way * Math.min(Math.max(least, off * way - ahead), off * way + most);
    }

    /** The same while it comes to rest on a target, which may move. After the last of it moves() is false. */
    public int[] land(double yaw, double pitch, double targetYaw, double targetPitch, double seconds, double degreesPerPixel) {
        double yawLeft = AimCurve.wrap(targetYaw - yaw);
        double pitchLeft = targetPitch - pitch;
        double jump = left == 0 ? Double.MAX_VALUE : Math.hypot(AimCurve.wrap(targetYaw - landsYaw), targetPitch - landsPitch);
        if (jump > MOVED_ON) {
            double ahead = yawLeft * Math.signum(yawSpeed);
            double brakes = ahead / (RUN_ON * Math.abs(yawSpeed)); // seconds, not to run past what is close ahead
            double needs = brakes >= round.slowDown / 2 && brakes < round.slowDown ? brakes
                : ahead > 0 ? Math.max(round.slowDown, 2 * ahead / Math.max(Math.abs(yawSpeed), round.speed))
                // noticed late, it can be far behind, and going back is not to be faster than looking round
                : Math.max(round.slowDown - ahead / BACK_SPEED, PEAK * (Math.abs(yawSpeed) * round.slowDown / 2 - ahead) / round.speed);
            // a small step on the way there needs only a part of that
            left = Math.max(left, needs * Math.min(1, 0.3 + jump / 15));
        }
        landsYaw = targetYaw;
        landsPitch = targetPitch;
        double turnYaw = 0;
        double turnPitch = 0;
        for (double rest = Math.min(seconds, MAX_FRAME); rest > 0 && left > LANDED; rest -= STEP) {
            double dt = Math.min(STEP, rest);
            yawPull += jerk(yawLeft - turnYaw, yawSpeed, yawPull) * dt;
            yawSpeed += yawPull * dt;
            turnYaw += yawSpeed * dt;
            pitchPull += jerk(pitchLeft - turnPitch, pitchSpeed, pitchPull) * dt;
            pitchSpeed += pitchPull * dt;
            turnPitch += pitchSpeed * dt;
            left -= dt;
        }
        int[] move = pixels(turnYaw, turnPitch, degreesPerPixel);
        if (left <= LANDED) stop();
        return move;
    }

    /** The change of pull now that brings it to rest there in the time left, with the least jerk on the way. */
    private double jerk(double way, double speed, double pull) {
        return 60 * way / (left * left * left) - 36 * speed / (left * left) - 9 * pull / left;
    }

    /** Goes slowly up and down between -1 and 1, never twice the same. */
    private double wander(int phase, double slow, double quick) {
        return 0.6 * Math.sin(slow * time + phases[phase]) + 0.4 * Math.sin(quick * time + phases[phase + 1]);
    }

    private int[] pixels(double turnYaw, double turnPitch, double degreesPerPixel) {
        double x = turnYaw / degreesPerPixel + yawRest;
        double y = turnPitch / degreesPerPixel + pitchRest;
        int dx = (int) Math.round(x);
        int dy = (int) Math.round(y);
        yawRest = x - dx;
        pitchRest = y - dy;
        return new int[] {dx, dy};
    }
}
