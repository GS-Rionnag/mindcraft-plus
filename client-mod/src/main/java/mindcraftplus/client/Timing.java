package mindcraftplus.client;

/** Counts what the mod costs, for tests: a tick has 50 ms for the whole game. */
public final class Timing {
    private long worst;
    private long sum;
    private int count;

    void add(long nanos) {
        worst = Math.max(worst, nanos);
        sum += nanos;
        count++;
    }

    /** {mean, worst, ticks} in milliseconds since the last time this was called. */
    public double[] take() {
        double[] all = {count == 0 ? 0 : sum / 1e6 / count, worst / 1e6, count};
        worst = 0;
        sum = 0;
        count = 0;
        return all;
    }
}
