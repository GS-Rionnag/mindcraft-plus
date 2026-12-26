package mindcraftplus.dev;

import com.google.gson.JsonObject;
import com.mojang.blaze3d.buffers.GpuBuffer;
import com.mojang.blaze3d.pipeline.RenderTarget;
import com.mojang.blaze3d.systems.RenderSystem;
import java.io.IOException;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import net.minecraft.client.Minecraft;

/**
 * Films what the player sees while Tape writes the run down. A row has per_tick pictures: picture p is of row p / per_tick, both from 0. The
 * rows are the clock, since the world's tick can jump: a picture that was not drawn in time is the one before it once more. The game gives
 * the pictures as they are to one ffmpeg, which has to be on this computer.
 */
final class Film {
    private static final int BUFFERS = 4; // pictures on their way from the graphics card
    private static final int WAITING = 8; // pictures ffmpeg has not taken yet. With more the film leaves some out, so that the game never waits for it
    private static final double EARLY = 1.0 / 6; // of a tick, half a frame: no frame is nearer to the time of a picture
    private static final int THREADS = 2;
    private static final int PATIENCE = 60; // seconds, for the end of ffmpeg

    private record Shot(long slot, byte[] pixels) {}

    private static final Shot END = new Shot(-1, null);

    private static volatile Film film;

    static boolean on() {
        return film != null;
    }

    /** Writes the number of the picture into it, to prove that a picture is of its row. */
    private static final boolean NUMBERED = "1".equals(System.getenv("MINDCRAFT_DEV_FILM_NUMBERS"));

    /** @return what this frame is, for the picture, or null */
    static String number() {
        return NUMBERED && film != null && film.due >= 0 ? film.due + " row " + (film.rows - 1) : null;
    }

    private final int per_tick;
    private final Path folder;
    private final int width;
    private final int height;
    private final Shrink small;
    private final long size;
    private final Process ffmpeg;
    private final Thread writer;
    private final BlockingQueue<Shot> shots = new LinkedBlockingQueue<>();
    private final Deque<GpuBuffer> buffers = new ArrayDeque<>();
    private final BlockingQueue<byte[]> spare = new LinkedBlockingQueue<>();
    private long rows;
    private long next; // the first picture that nobody has drawn
    private long due = -1; // the picture this frame is for
    private volatile int copying;
    private volatile long all; // pictures, known at the end
    private volatile long repeated;
    private volatile String broken;

    /** Of the game's thread, like all here that does not say otherwise. */
    static void start(Path folder, JsonObject how) {
        if (film != null) throw new IllegalStateException("a film is being made already");
        film = new Film(folder, how.get("width").getAsInt(), how.get("height").getAsInt(), Math.clamp(how.get("per_tick").getAsInt(), 1, 3),
            how.has("crf") ? how.get("crf").getAsInt() : 28, how.has("threads") ? how.get("threads").getAsInt() : THREADS);
    }

    private Film(Path folder, int to_width, int to_height, int per_tick, int crf, int threads) {
        this.per_tick = per_tick;
        this.folder = folder;
        width = to_width;
        height = to_height;
        small = new Shrink(width, height);
        size = 4L * width * height;
        String fps = String.valueOf(20 * per_tick);
        List<String> command = new ArrayList<>(List.of("ffmpeg", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", width + "x" + height,
            "-framerate", fps, "-i", "-", "-vf", "vflip"));
        // a key frame a second, so that a player can jump, and no pictures that need a later one, so that a film cut off by a killed game plays
        command.addAll(List.of("-c:v", "libx264", "-preset", "veryfast", "-crf", String.valueOf(crf), "-pix_fmt", "yuv420p", "-bf", "0", "-g", fps, "-threads", String.valueOf(threads),
            folder.resolve("film.mkv").toString()));
        try {
            Files.createDirectories(folder);
            ffmpeg = new ProcessBuilder(command).redirectErrorStream(true).redirectOutput(folder.resolve("ffmpeg.log").toFile()).start();
        } catch (IOException e) {
            throw new UncheckedIOException("no film without ffmpeg", e);
        }
        for (int i = 0; i < BUFFERS; i++) {
            buffers.add(RenderSystem.getDevice().createBuffer(() -> "Film", GpuBuffer.USAGE_MAP_READ | GpuBuffer.USAGE_COPY_DST, size));
        }
        for (int i = 0; i < WAITING; i++) spare.add(new byte[(int) size]);
        writer = new Thread(this::write, "mindcraft-dev-film");
        writer.setDaemon(true);
        writer.start();
    }

    /** Whether ffmpeg is behind. Who has no hurry waits for it, and no picture is left out. */
    static boolean behind() {
        return film != null && film.broken == null && film.spare.size() <= BUFFERS;
    }

    /** A row has been written. */
    static void row() {
        if (film != null) film.rows++;
    }

    /** @return whether this frame has to be drawn, for the film */
    static boolean due() {
        return film != null && film.isDue();
    }

    private boolean isDue() {
        due = -1;
        if (rows == 0) return false;
        long first = (rows - 1) * per_tick;
        long slot = Math.max(next, first);
        if (slot >= first + per_tick) return false; // this tick has all of its pictures
        double part = Minecraft.getInstance().getDeltaTracker().getGameTimeDeltaPartialTick(true);
        if (part < (double) (slot - first) / per_tick - EARLY) return false;
        due = slot;
        return true;
    }

    /** The frame has been drawn. */
    static void drawn(RenderTarget target) {
        if (film != null && film.due >= 0) film.copy(target);
    }

    private void copy(RenderTarget target) {
        long slot = due;
        due = -1;
        next = slot + 1;
        if (broken != null || buffers.isEmpty()) return;
        GpuBuffer buffer = buffers.poll();
        copying++;
        RenderSystem.getDevice().createCommandEncoder().copyTextureToBuffer(small.of(target), buffer, 0L, () -> {
            byte[] pixels = spare.poll();
            if (pixels != null) {
                try (GpuBuffer.MappedView view = RenderSystem.getDevice().createCommandEncoder().mapBuffer(buffer, true, false)) {
                    view.data().get(0, pixels);
                }
                shots.add(new Shot(slot, pixels));
            }
            buffers.add(buffer);
            copying--;
        }, 0);
    }

    /** In a thread of its own: hands the pictures to ffmpeg, and those that are missing as well. */
    private void write() {
        byte[] last = null;
        long written = 0;
        try (OutputStream out = ffmpeg.getOutputStream()) {
            while (true) {
                Shot shot = shots.take();
                byte[] fill = last != null ? last : shot.pixels;
                for (long until = shot == END ? all : shot.slot; written < until && fill != null; written++) {
                    out.write(fill);
                    repeated++;
                }
                if (shot == END) return;
                out.write(shot.pixels);
                written++;
                if (last != null) spare.add(last);
                last = shot.pixels;
            }
        } catch (IOException | InterruptedException e) {
            broken = "ffmpeg took no more pictures: " + e.getMessage();
        }
    }

    /** No more pictures. @return what finish needs, or null if there was no film */
    static Film stop() {
        Film done = film;
        film = null;
        if (done != null) done.all = done.rows * done.per_tick;
        return done;
    }

    /** Waits until the film is a whole file. Never in the game's thread, which still brings the last pictures. */
    void finish(JsonObject answer) {
        try {
            for (int i = 0; copying > 0 && i < 100; i++) Thread.sleep(20);
            shots.add(END);
            writer.join(TimeUnit.SECONDS.toMillis(PATIENCE));
            boolean closed = ffmpeg.waitFor(PATIENCE, TimeUnit.SECONDS);
            if (!closed) ffmpeg.destroyForcibly();
            Minecraft.getInstance().execute(() -> {
                buffers.forEach(GpuBuffer::close);
                small.close();
            });
            Path log = folder.resolve("ffmpeg.log");
            String complaint = Files.readString(log).strip();
            if (!closed || ffmpeg.exitValue() != 0 || broken != null) {
                answer.addProperty("error", "the film failed: " + (complaint.isEmpty() ? broken : complaint));
                return;
            }
            if (complaint.isEmpty()) Files.delete(log);
        } catch (IOException | InterruptedException e) {
            answer.addProperty("error", "the film failed: " + e);
            return;
        }
        JsonObject told = new JsonObject();
        told.addProperty("per_tick", per_tick);
        told.addProperty("pictures", all);
        told.addProperty("repeated", repeated);
        answer.add("film", told);
    }
}
