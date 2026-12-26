package mindcraftplus.client;

import mindcraftplus.client.motor.AimCurve;
import mindcraftplus.client.reader.Sight;
import net.minecraft.client.gui.GuiGraphicsExtractor;

/**
 * A ring where the eyes of the bot are, which are not where the crosshair is. What they are on shows through it. Node says where that is in the
 * world 20 times a second. It is drawn in every frame at the place on the screen that belongs to it, or it would lag
 * behind the picture while the head turns.
 */
final class EyesShown {
    private static final int[] COLORS = {0xFFFFFF, 0xFFD75F, 0x5FE07F}; // they wait or jump, go to something, know what it is
    private static final int[] ALPHAS = {0x90, 0xD8, 0xD8};
    private static final double FILLING = 0.12; // of that, inside the ring
    private static final double EDGE = 0.6; // of that, for the dark edge, without which a white ring is lost before planks, sky or snow
    private static final int RADIUS = 14;
    private static final int WIDTH = 2;
    private static final double JUMP = 0.05; // seconds, which is what a jump of the eyes takes
    private static final double STAYS = 0.8; // seconds after the last word about them
    private static final double FADES = 0.4;

    private boolean on;
    private double fromYaw;
    private double fromPitch;
    private double yaw;
    private double pitch;
    private int doing;
    private long told;

    boolean on() {
        return on;
    }

    void show(boolean show) {
        on = show;
        told = 0;
    }

    void at(double newYaw, double newPitch, int what) {
        long now = System.nanoTime();
        double part = told == 0 || since(now) > STAYS ? 1 : Math.min(1, since(now) / JUMP);
        double[] was = told == 0 ? new double[] {newYaw, newPitch} : between(part);
        fromYaw = was[0];
        fromPitch = was[1];
        yaw = newYaw;
        pitch = newPitch;
        doing = Math.clamp(what, 0, COLORS.length - 1);
        told = now;
    }

    private double since(long now) {
        return (now - told) / 1e9;
    }

    private double[] between(double part) {
        return new double[] {fromYaw + AimCurve.wrap(yaw - fromYaw) * part, fromPitch + (pitch - fromPitch) * part};
    }

    void draw(GuiGraphicsExtractor graphics, int width, int height) {
        double age = since(System.nanoTime());
        if (!on || told == 0 || age > STAYS + FADES) return;
        double[] at = between(Math.min(1, age / JUMP));
        double[] place = Sight.now().onScreen(at[0], at[1]);
        if (place == null) return;
        int x = (int) Math.round((place[0] + 1) / 2 * width);
        int y = (int) Math.round((1 - place[1]) / 2 * height);
        double alpha = ALPHAS[doing] * Math.clamp((STAYS + FADES - age) / FADES, 0, 1);
        ring(graphics, x, y, RADIUS, RADIUS - 1, (int) (alpha * EDGE) << 24);
        ring(graphics, x, y, RADIUS - 1, RADIUS - 1 - WIDTH, (int) alpha << 24 | COLORS[doing]);
        ring(graphics, x, y, RADIUS - 1 - WIDTH, 0, (int) (alpha * FILLING) << 24 | COLORS[doing]);
    }

    /** What lies between two circles. No point is drawn twice, or it would be darker there. */
    private static void ring(GuiGraphicsExtractor graphics, int x, int y, int outer, int inner, int color) {
        for (int row = -outer; row < outer; row++) {
            int to = half(outer, row);
            int from = half(inner, row);
            if (from == 0) {
                graphics.fill(x - to, y + row, x + to, y + row + 1, color);
            } else {
                graphics.fill(x - to, y + row, x - from, y + row + 1, color);
                graphics.fill(x + from, y + row, x + to, y + row + 1, color);
            }
        }
    }

    /** How far a circle reaches to either side in a row. */
    private static int half(int radius, int row) {
        double square = radius * radius - (row + 0.5) * (row + 0.5);
        return square <= 0 ? 0 : (int) Math.round(Math.sqrt(square));
    }
}
