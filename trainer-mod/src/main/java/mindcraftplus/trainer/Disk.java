package mindcraftplus.trainer;

import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.concurrent.LinkedBlockingQueue;

/**
 * The file of a recording, and the only place of this mod that writes to the disk: the build fails if another one does. Bytes are
 * gathered on the game's thread and given to a thread of their own twice a second, so that a slow disk costs no picture, and a game that goes
 * down loses half a second.
 */
final class Disk {
    private static final byte[] LAST = new byte[0];
    private static final int LONGEST_WAIT_MS = 3000; // for the disk, when a recording ends

    private final LinkedBlockingQueue<byte[]> waiting = new LinkedBlockingQueue<>();
    private final Thread writer;
    private byte[] buffer = new byte[1 << 16];
    private int used;
    private long written;
    private volatile String failed;

    Disk(Path file) throws IOException {
        Files.createDirectories(file.getParent());
        FileOutputStream out = new FileOutputStream(file.toFile());
        writer = new Thread(() -> write(out), "mindcraft-trainer");
        writer.setDaemon(true);
        writer.start();
    }

    private void write(FileOutputStream out) {
        try (out) {
            for (byte[] part = waiting.take(); part != LAST; part = waiting.take()) out.write(part);
        } catch (IOException | InterruptedException problem) {
            failed = String.valueOf(problem.getMessage());
        }
    }

    /** @return why nothing can be written any more, or null */
    String failed() {
        return failed;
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
