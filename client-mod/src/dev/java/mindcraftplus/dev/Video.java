package mindcraftplus.dev;

import com.google.gson.JsonObject;
import com.mojang.blaze3d.buffers.GpuBuffer;
import com.mojang.blaze3d.opengl.GlStateManager;
import com.mojang.blaze3d.opengl.GlTexture;
import com.mojang.blaze3d.pipeline.RenderTarget;
import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.textures.GpuTexture;
import com.mojang.blaze3d.textures.TextureFormat;
import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.net.InetAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.List;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL30;

/**
 * Sends what the player sees as a video while somebody watches this one test, and nothing at any other time. The pictures come at an
 * even pace, 60 a second or half of that if the game cannot keep up with 60: an even number is worth more to a watcher than a high one.
 * ffmpeg makes the video, in a process of its own. Each packet is a picture: its length, the length of its JSON, the JSON {n, key, at, tick,
 * width, height} and H.264 as Annex B. The test sends back "got n", and without these the video stops.
 */
final class Video {
    private static final int BUFFERS = 6; // pictures on their way from the graphics card
    private static final int SPARE = 6; // pictures ffmpeg has not taken yet. With more some are left out, so that the game never waits for it
    private static final long SECOND = 1_000_000_000L;
    private static final long ON_THE_WAY_MS = 1500; // the page shows them this much later, so that they come evenly
    private static final long NOBODY_MS = 3000;
    private static final long STILL_MS = 500; // after so long without a picture the last one is sent again: a still game is no broken line
    private static final long JUDGED = 3 * SECOND;
    private static final double ENOUGH = 0.9; // of the pictures that were due, or half as many are

    private record Shot(byte[] pixels, long at, long tick) {}

    /** A picture where the graphics card put it. */
    private record Mapped(GpuBuffer buffer, GpuBuffer.MappedView view, long at, long tick) {}

    private record Way(long n, long sent) {}

    private static volatile Video video;

    static boolean on() {
        return video != null;
    }

    /** The width that is drawn at least, or 0. */
    static int width() {
        Video now = video;
        return now == null ? 0 : now.width;
    }

    private final int width;
    private final int height;
    private final int size;
    private final Socket socket;
    private final Process ffmpeg;
    private final BlockingQueue<Mapped> mapped = new LinkedBlockingQueue<>();
    private final BlockingQueue<Shot> shots = new LinkedBlockingQueue<>();
    private final BlockingQueue<byte[]> spare = new LinkedBlockingQueue<>();
    private final ConcurrentLinkedQueue<Shot> inside = new ConcurrentLinkedQueue<>(); // what ffmpeg works on. It gives them back in order
    private final ConcurrentLinkedQueue<Way> on_the_way = new ConcurrentLinkedQueue<>();
    private volatile long heard = System.currentTimeMillis();
    private volatile boolean over;
    // of the game's thread
    private final Deque<GpuBuffer> buffers = new ArrayDeque<>();
    private GpuTexture small; // the picture in the size that is sent
    private long every;
    private long due = System.nanoTime();
    private boolean shows;
    private long judged = System.nanoTime();
    private int wanted;
    private int made;

    private Video(int port, int width, int height, int fps) {
        this.width = width;
        this.height = height;
        size = 4 * width * height;
        every = SECOND / fps;
        String rate = String.valueOf(fps);
        // No picture needs a later one or comes in another order, and a key picture is short enough for a thin line. The FLV around
        // each picture says how long it is. Without that one would have to wait for the next to know
        List<String> command = List.of("ffmpeg", "-loglevel", "error", "-probesize", "32", "-analyzeduration", "0", "-use_wallclock_as_timestamps", "1",
            "-f", "rawvideo", "-pix_fmt", "rgba", "-s", width + "x" + height, "-framerate", rate, "-i", "pipe:0",
            "-vf", "vflip,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-fps_mode", "passthrough",
            "-c:v", "libx264", "-preset", "veryfast", "-tune", "zerolatency", "-crf", "21", "-maxrate", "8M", "-bufsize", "2M", "-bf", "0",
            "-g", rate, "-force_key_frames", "expr:gte(t,n_forced)", "-forced-idr", "1", "-threads", "3", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
            "-flvflags", "no_duration_filesize", "-flush_packets", "1", "-f", "flv", "pipe:1");
        try {
            socket = new Socket(InetAddress.getLoopbackAddress(), port);
            socket.setTcpNoDelay(true);
            ffmpeg = new ProcessBuilder(command).redirectError(ProcessBuilder.Redirect.DISCARD).start();
        } catch (IOException e) {
            throw new UncheckedIOException("no video: " + e.getMessage(), e);
        }
        for (int i = 0; i < SPARE; i++) spare.add(new byte[size]);
        thread("fetch", this::fetch);
        thread("in", this::write);
        thread("out", this::send);
        thread("got", this::listen);
    }

    private static void thread(String name, Runnable work) {
        Thread thread = new Thread(work, "mindcraft-dev-video-" + name);
        thread.setDaemon(true);
        thread.start();
    }

    /** From any thread, and the game does not wait: ffmpeg is started before it hears of the video. */
    static void start(JsonObject request) {
        Video next = new Video(request.get("port").getAsInt(), request.get("width").getAsInt() & ~1, request.get("height").getAsInt() & ~1,
            Math.clamp(request.get("fps").getAsInt(), 1, 60));
        Minecraft.getInstance().execute(() -> {
            if (video != null) video.stop();
            video = next;
        });
    }

    /** Ends it. From any thread, more than once does no harm. */
    private void stop() {
        if (over) return;
        over = true;
        ffmpeg.destroy();
        try {
            socket.close();
        } catch (IOException ignored) { } // it is closed
        Minecraft.getInstance().execute(() -> {
            if (video == this) video = null;
            // those still on their way are closed when they arrive
            buffers.forEach(GpuBuffer::close);
            buffers.clear();
            if (small != null) small.close();
            small = null;
            if (from >= 0) {
                GlStateManager._glDeleteFramebuffers(from);
                GlStateManager._glDeleteFramebuffers(to);
            }
        });
    }

    // ---- in the game's thread ----

    /** @return whether this frame has to be drawn, for the video */
    static boolean due() {
        return video != null && video.isDue();
    }

    private boolean isDue() {
        shows = false;
        long now = System.nanoTime();
        if (over) return false;
        if (System.currentTimeMillis() - heard > NOBODY_MS) {
            stop();
            return false;
        }
        // half a frame early is as near to its time as it can get
        if (now < due - SECOND / 120) return false;
        // what cannot be made up for is left out, or many would come at once
        due = Math.max(due + every, now - every);
        wanted++;
        if (now - judged > JUDGED) {
            if (made < ENOUGH * wanted && every < SECOND / 30) every *= 2;
            judged = now;
            wanted = made = 0;
        }
        Way oldest = on_the_way.peek();
        if (oldest != null && System.currentTimeMillis() - oldest.sent > ON_THE_WAY_MS) {
            made++; // the line is slow, not the game
            return false;
        }
        shows = true;
        return true;
    }

    /** The frame has been drawn. */
    static void drawn(RenderTarget target) {
        if (video != null && video.shows) video.copy(target);
    }

    private void copy(RenderTarget target) {
        shows = false;
        if (small == null) {
            small = RenderSystem.getDevice().createTexture("Video", GpuTexture.USAGE_COPY_SRC | GpuTexture.USAGE_RENDER_ATTACHMENT, TextureFormat.RGBA8, width, height, 1, 1);
            for (int i = 0; i < BUFFERS; i++) {
                buffers.add(RenderSystem.getDevice().createBuffer(() -> "Video", GpuBuffer.USAGE_MAP_READ | GpuBuffer.USAGE_COPY_DST, size));
            }
        }
        if (buffers.isEmpty() || spare.isEmpty()) return; // ffmpeg is behind
        made++;
        shrink(target);
        GpuBuffer buffer = buffers.poll();
        long at = System.currentTimeMillis();
        ClientLevel level = Minecraft.getInstance().level;
        long tick = level == null ? -1 : level.getGameTime();
        RenderSystem.getDevice().createCommandEncoder().copyTextureToBuffer(small, buffer, 0L, () -> {
            if (over) {
                buffer.close();
                return;
            }
            long began = System.nanoTime();
            mapped.add(new Mapped(buffer, RenderSystem.getDevice().createCommandEncoder().mapBuffer(buffer, true, false), at, tick));
            Drawing.fetch_pace.add(System.nanoTime() - began);
        }, 0);
    }

    private int from = -1;
    private int to = -1;

    /** The graphics card makes the picture as large as it is sent. */
    private void shrink(RenderTarget target) {
        if (from < 0) {
            from = GlStateManager.glGenFramebuffers();
            to = GlStateManager.glGenFramebuffers();
        }
        attach(GL30.GL_READ_FRAMEBUFFER, from, target.getColorTexture());
        attach(GL30.GL_DRAW_FRAMEBUFFER, to, small);
        GlStateManager._disableScissorTest(); // it would cut the picture
        GL30.glBlitFramebuffer(0, 0, target.width, target.height, 0, 0, width, height, GL11.GL_COLOR_BUFFER_BIT, GL11.GL_LINEAR);
        GlStateManager._glBindFramebuffer(GL30.GL_READ_FRAMEBUFFER, 0);
        GlStateManager._glBindFramebuffer(GL30.GL_DRAW_FRAMEBUFFER, 0);
    }

    private static void attach(int where, int fbo, GpuTexture texture) {
        GlStateManager._glBindFramebuffer(where, fbo);
        GlStateManager._glFramebufferTexture2D(where, GL30.GL_COLOR_ATTACHMENT0, GL11.GL_TEXTURE_2D, ((GlTexture) texture).glId(), 0);
    }

    private void giveBack(Mapped picture) {
        picture.view.close();
        if (over) picture.buffer.close();
        else buffers.add(picture.buffer);
    }

    // ---- in threads of its own ----

    /** Copies the pictures out of the memory they share with the graphics card. It takes 2 ms for each, which the game has better uses for. */
    private void fetch() {
        try {
            while (!over || !mapped.isEmpty()) {
                Mapped picture = mapped.poll(STILL_MS, TimeUnit.MILLISECONDS);
                if (picture == null) continue;
                byte[] pixels = over ? null : spare.poll();
                if (pixels != null) {
                    picture.view.data().get(0, pixels);
                    shots.add(new Shot(pixels, picture.at, picture.tick));
                }
                Minecraft.getInstance().execute(() -> giveBack(picture));
            }
        } catch (InterruptedException ignored) { } // nobody does that
    }


    /** Hands the pictures to ffmpeg, and the last one again when there is none for a while. */
    private void write() {
        Shot last = null;
        try (OutputStream out = ffmpeg.getOutputStream()) {
            while (!over) {
                Shot shot = shots.poll(STILL_MS, TimeUnit.MILLISECONDS);
                if (shot == null) {
                    if (System.currentTimeMillis() - heard > NOBODY_MS) break; // also when the game stands still
                    if (last == null) continue;
                    shot = new Shot(last.pixels, System.currentTimeMillis(), last.tick);
                }
                inside.add(shot);
                out.write(shot.pixels);
                out.flush();
                if (last != null && last.pixels != shot.pixels) spare.add(last.pixels);
                last = shot;
            }
        } catch (IOException | InterruptedException ignored) { } // it is over
        stop();
    }

    /** Reads what ffmpeg made, FLV, and sends a packet for each picture. */
    private void send() {
        try (DataInputStream in = new DataInputStream(new BufferedInputStream(ffmpeg.getInputStream(), 1 << 16));
             DataOutputStream out = new DataOutputStream(socket.getOutputStream())) {
            in.skipNBytes(13); // the head of the file
            byte[] head = new byte[0]; // what a decoder has to know before a key picture
            long n = 0;
            while (!over) {
                int kind = in.readUnsignedByte();
                byte[] tag = new byte[in.readUnsignedShort() << 8 | in.readUnsignedByte()];
                in.skipNBytes(7);
                in.readFully(tag);
                in.skipNBytes(4);
                if (kind != 9 || tag.length < 5) continue;
                if (tag[1] == 0) head = parameters(tag);
                if (tag[1] != 1) continue;
                Shot shot = inside.poll();
                if (shot == null) throw new IOException("more pictures than were given");
                boolean key = (tag[0] & 0xf0) == 0x10;
                ByteArrayOutputStream picture = new ByteArrayOutputStream(tag.length + head.length);
                if (key) picture.write(head);
                units(tag, 5, picture);
                JsonObject about = new JsonObject();
                about.addProperty("n", ++n);
                about.addProperty("key", key);
                about.addProperty("at", shot.at);
                about.addProperty("tick", shot.tick);
                about.addProperty("width", width);
                about.addProperty("height", height);
                byte[] text = about.toString().getBytes(StandardCharsets.UTF_8);
                ByteArrayOutputStream packet = new ByteArrayOutputStream(8 + text.length + picture.size());
                DataOutputStream parts = new DataOutputStream(packet);
                parts.writeInt(4 + text.length + picture.size());
                parts.writeInt(text.length);
                parts.write(text);
                picture.writeTo(parts);
                on_the_way.add(new Way(n, System.currentTimeMillis()));
                out.write(packet.toByteArray());
            }
        } catch (IOException ignored) { } // it is over
        stop();
    }

    /** The sets of parameters, from the way MP4 and FLV write them. */
    private static byte[] parameters(byte[] tag) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        int at = 10;
        for (int kind = 0; kind < 2; kind++) { // sequence and picture
            int count = tag[at++] & (kind == 0 ? 0x1f : 0xff);
            for (int i = 0; i < count; i++) {
                int length = (tag[at] & 255) << 8 | tag[at + 1] & 255;
                begin(out);
                out.write(tag, at + 2, length);
                at += 2 + length;
            }
        }
        return out.toByteArray();
    }

    /** Units with their length before them become units with a start code. */
    private static void units(byte[] from, int at, ByteArrayOutputStream out) {
        while (at + 4 <= from.length) {
            int length = (from[at] & 255) << 24 | (from[at + 1] & 255) << 16 | (from[at + 2] & 255) << 8 | from[at + 3] & 255;
            begin(out);
            out.write(from, at + 4, length);
            at += 4 + length;
        }
    }

    private static void begin(ByteArrayOutputStream out) {
        out.write(0);
        out.write(0);
        out.write(0);
        out.write(1);
    }

    /** What arrived where it is watched. */
    private void listen() {
        try (BufferedReader in = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8))) {
            for (String line = in.readLine(); line != null; line = in.readLine()) {
                long got = Long.parseLong(line.strip());
                heard = System.currentTimeMillis();
                while (!on_the_way.isEmpty() && on_the_way.peek().n <= got) on_the_way.poll();
            }
        } catch (IOException ignored) { } // it is over
        stop();
    }
}
