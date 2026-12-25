package mindcraftplus.client.motor;

import java.util.Random;

/**
 * Turns "aim there" into mouse movement that speeds up, slows down and has a top speed, like a hand on a mouse. Each
 * turn varies a little, and the two axes do not finish together, which bends the path. Works in degrees and hands out
 * whole pixels. It is given the real angles every frame, so it corrects for whatever the game made of the last move.
 *
 * Once it is there the mouse is still. The target almost never lies on a whole pixel, so without a place to rest it would
 * hunt between two of them for ever. Each axis rests by itself, or one would hunt while the other follows something.
 */
public final class AimCurve {
    private static final double WIDEST_STOP = 0.6; // degrees
    private static final double NEW_TURN = 8;
    private static final double STEP = 0.004;
    private static final double MAX_FRAME = 0.1;

    private final Random random;
    private double yawSpeed;
    private double pitchSpeed;
    private double yawRest; // the part of a pixel not moved yet
    private double pitchRest;
    private boolean yawStill;
    private boolean pitchStill;
    private boolean upright;
    private double yawStiffness = 11;
    private double pitchStiffness = 11;
    private double topSpeed = 320;
    private double lastTargetYaw = Double.NaN;
    private double lastTargetPitch = Double.NaN;

    public AimCurve(Random random) {
        this.random = random;
    }

    public void stop() {
        yawSpeed = pitchSpeed = yawRest = pitchRest = 0;
        yawStill = pitchStill = upright = false;
        lastTargetYaw = lastTargetPitch = Double.NaN;
    }

    /** Whether it has arrived and rests. */
    public boolean still() {
        return yawStill && pitchStill;
    }

    /**
     * The mouse movement for one frame, in pixels: {right, down}.
     * @param seconds since the last frame
     * @param degreesPerPixel how far the view turns for a pixel at the player's mouse sensitivity
     * @param size how far off the target the view may be and still be on it, in degrees. It stops well within that, not in
     *     the exact middle, and starts again when the target has moved nearly that far off
     */
    public int[] frame(double yaw, double pitch, double targetYaw, double targetPitch, double seconds, double degreesPerPixel, double size) {
        return frame(yaw, pitch, targetYaw, targetPitch, 0, 0, seconds, degreesPerPixel, size);
    }

    /** The same for a target that goes past at this rate, in degrees a second. The view goes along with it and does not trail behind. */
    public int[] frame(double yaw, double pitch, double targetYaw, double targetPitch, double yawRate, double pitchRate, double seconds,
        double degreesPerPixel, double size) {
        if (Double.isNaN(lastTargetYaw)
            || Math.hypot(wrap(targetYaw - lastTargetYaw), targetPitch - lastTargetPitch) > NEW_TURN) vary();
        lastTargetYaw = targetYaw;
        lastTargetPitch = targetPitch;

        double yawLeft = wrap(targetYaw - yaw);
        double pitchLeft = targetPitch - pitch;
        double stop = Math.max(Math.min(size * 0.3, WIDEST_STOP), degreesPerPixel * 0.75);
        double start = Math.max(Math.max(size * 0.7, stop * 1.5), degreesPerPixel * 1.5);
        // near straight up or down yaw hardly matters, though its number can be half a turn off and jump about as the player
        // moves. When looking straight up is good enough, that is what one does
        upright = 90 - Math.abs(targetPitch) <= (upright ? size * 0.9 : size * 0.8);
        double flat = Math.cos(Math.toRadians(targetPitch)); // what a degree of yaw is worth
        if (upright) {
            stop = Math.max(Math.min(stop, size * 0.1), degreesPerPixel * 0.75);
            yawLeft = 0;
            pitchLeft = Math.copySign(90, targetPitch) - pitch;
        }
        double yawOff = 2 * Math.toDegrees(Math.asin(Math.sin(Math.toRadians(Math.abs(yawLeft) / 2)) * flat));
        yawStill = rests(yawStill, yawOff, yawSpeed * flat, stop, start);
        pitchStill = rests(pitchStill, pitchLeft, pitchSpeed, stop, start);
        if (yawStill) yawLeft = yawSpeed = yawRest = 0;
        if (pitchStill) pitchLeft = pitchSpeed = pitchRest = 0;
        double alongYaw = yawStill || upright ? 0 : yawRate;
        double alongPitch = pitchStill ? 0 : pitchRate;
        double turnYaw = 0;
        double turnPitch = 0;
        // small fixed steps, so that a slow frame (a minimized window draws 10 a second) does not overshoot
        for (double left = Math.min(seconds, MAX_FRAME); left > 0; left -= STEP) {
            double dt = Math.min(STEP, left);
            // a critically damped spring: gets there without swinging past
            yawSpeed += (yawStiffness * yawStiffness * (yawLeft - turnYaw) + 2 * yawStiffness * (alongYaw - yawSpeed)) * dt;
            pitchSpeed += (pitchStiffness * pitchStiffness * (pitchLeft - turnPitch) + 2 * pitchStiffness * (alongPitch - pitchSpeed)) * dt;
            yawLeft += alongYaw * dt;
            pitchLeft += alongPitch * dt;
            double speed = Math.hypot(yawSpeed, pitchSpeed);
            if (speed > topSpeed) {
                yawSpeed *= topSpeed / speed;
                pitchSpeed *= topSpeed / speed;
            }
            turnYaw += yawSpeed * dt;
            turnPitch += pitchSpeed * dt;
        }
        double x = turnYaw / degreesPerPixel + yawRest;
        double y = turnPitch / degreesPerPixel + pitchRest;
        int dx = (int) Math.round(x);
        int dy = (int) Math.round(y);
        yawRest = x - dx;
        pitchRest = y - dy;
        return new int[] {dx, dy};
    }

    private static boolean rests(boolean still, double left, double speed, double stop, double start) {
        // the last bit of a turn is slow. One that is fast is on its way through
        return Math.abs(left) <= (still ? start : stop) && (still || Math.abs(speed) <= 2 + 16 * stop);
    }

    private void vary() {
        yawStiffness = 9 + 4 * random.nextDouble();
        pitchStiffness = yawStiffness * (0.75 + 0.4 * random.nextDouble());
        topSpeed = 240 + 160 * random.nextDouble();
    }

    public static double wrap(double degrees) {
        double wrapped = degrees % 360;
        if (wrapped >= 180) wrapped -= 360;
        if (wrapped < -180) wrapped += 360;
        return wrapped;
    }
}
