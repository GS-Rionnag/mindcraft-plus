package mindcraftplus.dev;

import com.google.gson.JsonObject;
import java.util.Arrays;

/** How evenly the game ran since it was last asked: a test in a game that lags says little. All in milliseconds. */
public final class Pace {
    private static final int MOST = 60 * 3600; // an hour of frames

    private float[] values = new float[1024];
    private int count;
    private long last;
    private final float[] recent = new float[600];
    private int recents;

    /** Something that should come at even times has come. */
    public synchronized void beat() {
        long now = System.nanoTime();
        if (last != 0) add(now - last);
        last = now;
    }

    public synchronized void add(long nanos) {
        if (recents < recent.length) recent[recents++] = nanos / 1e6f;
        if (count == MOST) return;
        if (count == values.length) values = Arrays.copyOf(values, 2 * count);
        values[count++] = nanos / 1e6f;
    }

    /** What there was since the last time, which it forgets. */
    public synchronized JsonObject take() {
        float[] sorted = Arrays.copyOf(values, count);
        count = 0;
        Arrays.sort(sorted);
        JsonObject answer = new JsonObject();
        answer.addProperty("count", sorted.length);
        if (sorted.length == 0) return answer;
        double sum = 0;
        for (float value : sorted) sum += value;
        answer.addProperty("mean", round(sum / sorted.length));
        answer.addProperty("half", round(sorted[sorted.length / 2]));
        answer.addProperty("p95", round(sorted[(int) (0.95 * (sorted.length - 1))]));
        answer.addProperty("p99", round(sorted[(int) (0.99 * (sorted.length - 1))]));
        answer.addProperty("most", round(sorted[sorted.length - 1]));
        return answer;
    }

    /** What 95% of them stayed within since this was last asked, for whoever watches while a test runs. 0 when there was nothing. */
    public synchronized double lately() {
        if (recents == 0) return 0;
        Arrays.sort(recent, 0, recents);
        double value = recent[(int) (0.95 * (recents - 1))];
        recents = 0;
        return round(value);
    }

    private static double round(double value) {
        return Math.round(value * 100) / 100.0;
    }
}
