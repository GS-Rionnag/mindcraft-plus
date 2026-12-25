package mindcraftplus.client.link;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Queue;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * The connection to mindcraft on this computer. The mod is the side that connects, so it opens no port. It keeps
 * trying until mindcraft is there. Where to connect and the token are in a file in the user's home folder, which
 * mindcraft writes when it starts.
 */
public final class Link {
    private static final int RETRY_SECONDS = 2;
    // mindcraft pings every second. Without a word for this long it hangs, and the bot must not run on
    private static final long SILENCE_NANOS = TimeUnit.SECONDS.toNanos(5);
    private static final int MAX_WAITING = 3;

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    private final ScheduledExecutorService thread = Executors.newSingleThreadScheduledExecutor(task -> {
        Thread worker = new Thread(task, "mindcraft-link");
        worker.setDaemon(true);
        return worker;
    });
    private final Queue<JsonObject> received = new ConcurrentLinkedQueue<>();
    private final AtomicInteger waiting = new AtomicInteger();
    private CompletableFuture<?> sending = CompletableFuture.completedFuture(null);
    private volatile WebSocket socket;
    private volatile long lastHeard;

    public void start() {
        thread.scheduleWithFixedDelay(this::check, 0, RETRY_SECONDS, TimeUnit.SECONDS);
    }

    public boolean connected() {
        return socket != null;
    }

    /** The next message, or null. For the game's own thread. */
    public JsonObject poll() {
        return received.poll();
    }

    public void send(JsonObject message) {
        send(message, false);
    }

    /** Sends something that is soon out of date, unless the ones before it are still on their way. */
    public void sendLatest(JsonObject message) {
        send(message, true);
    }

    private synchronized void send(JsonObject message, boolean canSkip) {
        WebSocket to = socket;
        if (to == null || canSkip && waiting.get() >= MAX_WAITING) return;
        String text = message.toString();
        waiting.incrementAndGet();
        // one at a time: the socket refuses a message while the one before it is being sent
        sending = sending.handle((done, error) -> null)
            .thenCompose(ready -> to.sendText(text, true))
            .whenComplete((done, error) -> {
                waiting.decrementAndGet();
                if (error != null) drop(to);
            });
    }

    private void check() {
        try {
            WebSocket current = socket;
            if (current != null) {
                if (System.nanoTime() - lastHeard > SILENCE_NANOS) drop(current);
                return;
            }
            Path file = file();
            if (!Files.exists(file)) return;
            JsonObject config = JsonParser.parseString(Files.readString(file)).getAsJsonObject();
            URI address = URI.create("ws://127.0.0.1:" + config.get("port").getAsInt() + "/");
            WebSocket opened = http.newWebSocketBuilder()
                .connectTimeout(Duration.ofSeconds(3))
                .header("Authorization", "Bearer " + config.get("token").getAsString())
                .buildAsync(address, new Listener())
                .get(5, TimeUnit.SECONDS);
            lastHeard = System.nanoTime();
            received.clear();
            socket = opened;
            opened.request(1);
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
        } catch (Exception notThere) {
            // mindcraft is not running, or is just stopping. Tried again in a moment
        }
    }

    private static Path file() throws IOException {
        String elsewhere = System.getenv("MINDCRAFT_CLIENT_FILE");
        return elsewhere != null ? Path.of(elsewhere) : Path.of(System.getProperty("user.home"), ".mindcraft-plus", "client.json");
    }

    private void drop(WebSocket which) {
        if (socket == which) socket = null;
        which.abort();
    }

    private final class Listener implements WebSocket.Listener {
        private final StringBuilder text = new StringBuilder();

        @Override
        public void onOpen(WebSocket opened) {
            // messages are asked for once the socket is in place
        }

        @Override
        public CompletionStage<?> onText(WebSocket from, CharSequence part, boolean last) {
            lastHeard = System.nanoTime();
            text.append(part);
            if (last) {
                try {
                    received.add(JsonParser.parseString(text.toString()).getAsJsonObject());
                } catch (RuntimeException notJson) {
                    drop(from);
                }
                text.setLength(0);
            }
            from.request(1);
            return null;
        }

        @Override
        public CompletionStage<?> onPing(WebSocket from, java.nio.ByteBuffer message) {
            lastHeard = System.nanoTime();
            from.request(1);
            return null;
        }

        @Override
        public CompletionStage<?> onClose(WebSocket from, int code, String reason) {
            drop(from);
            return null;
        }

        @Override
        public void onError(WebSocket from, Throwable error) {
            drop(from);
        }
    }
}
