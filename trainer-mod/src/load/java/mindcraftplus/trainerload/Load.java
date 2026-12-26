package mindcraftplus.trainerload;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.rendering.v1.hud.HudElementRegistry;
import net.minecraft.client.Minecraft;
import net.minecraft.resources.Identifier;
import org.lwjgl.glfw.GLFW;

/**
 * Hands that never rest, for the test of an hour: a mouse that reports a thousand movements a second, by the callback the window itself calls, and keys. It is
 * no part of the trainer. What the test asks is in load.txt in the game folder: movements a second, and a number that says "measure anew" when it
 * changes. load-says.txt answers with what the pictures and the memory were since then.
 */
public final class Load implements ClientModInitializer {
    private static final int W = 87, D = 68;
    private final double[] pictures = new double[2_000_000]; // milliseconds from one to the next
    private int measured;
    private long last, sent, ticks, handling, handled;
    private double owed, x, y;
    private int each, asked = -1, keys;
    private boolean down;

    @Override
    public void onInitializeClient() {
        Path game = Minecraft.getInstance().gameDirectory.toPath();
        HudElementRegistry.addLast(Identifier.fromNamespaceAndPath("mindcraft-trainer-load", "hands"), (graphics, delta) -> picture());
        ClientTickEvents.END_CLIENT_TICK.register(minecraft -> {
            if (++ticks % 20 == 0) talk(game);
            if (each > 0 && ticks % 7 == 0) {
                down = !down;
                key(ticks % 2 == 0 ? W : D);
            }
        });
    }

    private void key(int key) {
        long window = Minecraft.getInstance().getWindow().handle();
        var callback = GLFW.glfwSetKeyCallback(window, null);
        GLFW.glfwSetKeyCallback(window, callback);
        callback.invoke(window, key, 0, 1, 0);
        callback.invoke(window, key, 0, 0, 0);
        keys += 2;
    }

    private void picture() {
        long now = System.nanoTime();
        double ms = (now - last) / 1e6;
        last = now;
        if (measured < pictures.length) pictures[measured++] = ms;
        if (each == 0 || Minecraft.getInstance().screen != null) return;
        long window = Minecraft.getInstance().getWindow().handle();
        var callback = GLFW.glfwSetCursorPosCallback(window, null);
        GLFW.glfwSetCursorPosCallback(window, callback);
        // not all of them after a halt: a mouse would not have waited either
        long before = System.nanoTime(), first = sent;
        for (owed = Math.min(owed + each * ms / 1000, each / 4.0); owed >= 1; owed--) {
            // the test knows this row, so it sees when one is missing or changed
            sent++;
            x += sent * 7919 % 13 - 6;
            y += sent * 104729 % 7 - 3;
            callback.invoke(window, x, y);
        }
        handling += System.nanoTime() - before;
        handled += sent - first;
        last = System.nanoTime(); // the time of a picture is told without its movements, which are told by themselves
    }

    private void talk(Path game) {
        try {
            Path file = game.resolve("load.txt");
            if (!Files.exists(file)) return;
            String[] words = Files.readString(file).trim().split(" ");
            if (words.length < 2) return; // it is being written
            each = Integer.parseInt(words[0]);
            int ask = Integer.parseInt(words[1]);
            if (ask == asked) return;
            double[] sorted = Arrays.copyOf(pictures, measured);
            Arrays.sort(sorted);
            System.gc();
            long used = Runtime.getRuntime().totalMemory() - Runtime.getRuntime().freeMemory();
            Files.writeString(game.resolve("load-says.txt"), String.format("{\"answers\":%d,\"pictures\":%d,\"mean\":%.4f,\"half\":%.4f,\"p95\":%.4f,\"p99\":%.4f,\"movement\":%.3f,\"memory\":%d,\"sent\":%d,\"keys\":%d}",
                asked, measured, Arrays.stream(sorted).average().orElse(0), at(sorted, 0.5), at(sorted, 0.95), at(sorted, 0.99), handled == 0 ? 0 : handling / 1000.0 / handled, used, sent, keys));
            asked = ask;
            measured = 0;
            handling = handled = 0;
            last = System.nanoTime();
        } catch (IOException | NumberFormatException later) {
            // the test is just writing it
        }
    }

    private static double at(double[] sorted, double part) {
        return sorted.length == 0 ? 0 : sorted[(int) (part * (sorted.length - 1))];
    }
}
