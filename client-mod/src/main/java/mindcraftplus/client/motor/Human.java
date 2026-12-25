package mindcraftplus.client.motor;

/**
 * What the hands may do at most. The numbers and what they mean are in src/body/human.js, and nowhere else: Node sends them when the bot
 * takes control.
 */
public record Human(int reactionTicks, double slowestTop, double fastestTop, double softest, double sharpest, int clickTicks) {
    private static final double TICK_MS = 50;

    public static Human of(double reactionMs, double[] turnSpeed, double[] turnSharpness, double clicksPerSecond) {
        for (double value : new double[] {turnSpeed[0], turnSpeed[1], turnSharpness[0], turnSharpness[1], clicksPerSecond}) {
            if (!(value > 0)) throw new IllegalArgumentException("a human limit has to be more than 0");
        }
        return new Human((int) Math.ceil(Math.max(reactionMs, 0) / TICK_MS), turnSpeed[0], turnSpeed[1], turnSharpness[0], turnSharpness[1],
            (int) Math.ceil(1000 / clicksPerSecond / TICK_MS));
    }
}
