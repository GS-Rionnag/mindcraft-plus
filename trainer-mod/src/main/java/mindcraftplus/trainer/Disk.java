package mindcraftplus.trainer;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.Arrays;
import java.util.concurrent.LinkedBlockingQueue;

/**
 * The file of a recording, and the only place of this mod that writes to the disk: the build fails if another one does. Bytes are
 * gathered on the game's thread and given to a thread of their own twice a second, so that a slow disk costs no picture, and a game that goes
 * down loses half a second.
 */
final class Disk {
    private static final byte[] LAST = new byte[0];
    private static final int LONGEST_WAIT_MS = 10_000; // for the disk, when the game closes
    private static final int MOST = 1000; // files of the same second

    private final LinkedBlockingQueue<byte[]> waiting = new LinkedBlockingQueue<>();
    private final Thread writer;
    private final String name;
    private byte[] buffer = new byte[1 << 16];
    private int used;
    private long written;
    private volatile String failed;

    /** Makes a new file, and never touches one that is there: then the new one gets a number behind its name. */
    Disk(Path folder, String wished, String ending) throws IOException {
        Files.createDirectories(folder);
        OutputStream out = null;
        String free = wished + ending;
        for (int number = 2; out == null; number++) {
            try {
                out = Files.newOutputStream(folder.resolve(free), StandardOpenOption.CREATE_NEW);
            } catch (FileAlreadyExistsException taken) {
                if (number > MOST) throw taken;
                free = wished + "-" + number + ending;
            }
        }
        name = free;
        OutputStream file = out;
        writer = new Thread(() -> write(file), "mindcraft-trainer");
        writer.setDaemon(true);
        writer.start();
    }

    private void write(OutputStream out) {
        try (out) {
            for (byte[] part = waiting.take(); part != LAST; part = waiting.take()) out.write(part);
        } catch (Throwable problem) { // also when there is no memory left: a file that is not whole must never be called saved
            failed = Trainer.kind(problem);
        }
    }

    /** @return why nothing can be written any more, or null */
    String failed() {
        return failed;
    }

    String name() {
        return name;
    }

    /** Whether all is written, or never will be. */
    boolean done() {
        return !writer.isAlive();
    }

    long size() {
        return written + used;
    }

    void handOver() {
        if (used == 0) return;
        waiting.add(Arrays.copyOf(buffer, used));
        written += used;
        used = 0;
    }

    void close() {
        handOver();
        waiting.add(LAST);
    }

    /** Only for a game that closes, which would take the writer with it. */
    void await() {
        try {
            writer.join(LONGEST_WAIT_MS);
        } catch (InterruptedException stop) {
            Thread.currentThread().interrupt();
        }
    }

    // ---- numbers and words ----

    void u8(int value) {
        if (used == buffer.length) buffer = Arrays.copyOf(buffer, 2 * used);
        buffer[used++] = (byte) value;
    }

    /** Seven bits a byte, the lowest first, so that small numbers are short. */
    void varint(long value) {
        while ((value & ~0x7FL) != 0) {
            u8((int) (value & 0x7F | 0x80));
            value >>>= 7;
        }
        u8((int) value);
    }

    /** The same for numbers that may be below zero. */
    void signed(long value) {
        varint(value << 1 ^ value >> 63);
    }

    void f32(float value) {
        int bits = Float.floatToRawIntBits(value);
        for (int i = 0; i < 32; i += 8) u8(bits >>> i);
    }

    void f64(double value) {
        long bits = Double.doubleToRawLongBits(value);
        for (int i = 0; i < 64; i += 8) u8((int) (bits >>> i));
    }

    void text(String value) {
        byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
        varint(bytes.length);
        for (byte one : bytes) u8(one);
    }
}
