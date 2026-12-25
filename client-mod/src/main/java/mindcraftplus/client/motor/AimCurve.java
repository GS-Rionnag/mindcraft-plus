package mindcraftplus.client.motor;

import java.util.Random;

/**
 * Turns "aim there" into mouse movement that speeds up, slows down and has a top speed, like a hand on a mouse. Each
 * turn varies a little, and the two axes do not finish together, which bends the path. Works in degrees and hands out
 * whole pixels. It is given the real angles every frame, so it corrects for whatever the game made of the last move.
 */
public final class AimCurve {
    /** Close enough to count as aimed, in degrees. */
    public static final double AIMED = 0.6;
    private static final double NEW_TURN = 8;
    private static final double STEP = 0.004;
    private static final double MAX_FRAME = 0.1;

    private final Random random;
    private double yawSpeed;
    private double pitchSpeed;
    private double yawRest;
    private double pitchRest;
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
        lastTargetYaw = lastTargetPitch = Double.NaN;
    }

    /**
     * The mouse movement for one frame, in pixels: {right, down}.
     * @param seconds since the last frame
     * @param degreesPerPixel how far the view turns for a pixel at the player's mouse sensitivity
     */
    public int[] frame(double yaw, double pitch, double targetYaw, double targetPitch, double seconds, double degreesPerPixel) {
        if (Double.isNaN(lastTargetYaw)
            || Math.hypot(wrap(targetYaw - lastTargetYaw), targetPitch - lastTargetPitch) > NEW_TURN) vary();
        lastTargetYaw = targetYaw;
        lastTargetPitch = targetPitch;

        double yawLeft = wrap(targetYaw - yaw);
        double pitchLeft = targetPitch - pitch;
        double turnYaw = 0;
        double turnPitch = 0;
        // small fixed steps, so that a slow frame (a minimized window draws 10 a second) does not overshoot
        for (double left = Math.min(seconds, MAX_FRAME); left > 0; left -= STEP) {
            double dt = Math.min(STEP, left);
            // a critically damped spring: gets there without swinging past
            yawSpeed += (yawStiffness * yawStiffness * (yawLeft - turnYaw) - 2 * yawStiffness * yawSpeed) * dt;
            pitchSpeed += (pitchStiffness * pitchStiffness * (pitchLeft - turnPitch) - 2 * pitchStiffness * pitchSpeed) * dt;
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
