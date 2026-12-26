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
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.locks.LockSupport;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL30;

/**
 * Sends what the player sees as a video while somebody watches this one test, and nothing at any other time. The pictures come at an
 * even pace, 60 a second or half of that if the game cannot keep up with 60: an even number is worth more to a watcher than a high one.
 * Without a screen the processor draws a game, which is too slow for this: the game goes over to the graphics card first, and back when
 * nobody watches any more. ffmpeg makes the video, in a process of its own. Each packet is a picture: its length, the length of its JSON, the JSON {n, key, at, tick,
 * width, height} and H.264 as Annex B. The test sends back "got n", and without these the video stops.
 */
final class Video {
    private static final int BUFFERS = 6; // pictures on their way from the graphics card
    // pictures ffmpeg has not taken yet, a third of a second. With more some are left out, so that the game never waits for it
    private static final int SPARE = 20;
    private static final long SECOND = 1_000_000_000L;
    private static final long ON_THE_WAY_MS = 1500; // the page shows them this much later, so that they come evenly
    private static final long NOBODY_MS = 3000;
    private static final long STILL_MS = 500; // after so long without a picture the last one is sent again: a still game is no broken line
    private static final int CATCHES_UP = 2; // frames that come late are made up for at once, but no more than these: many at once would be a jump
    private static final long JUDGED = SECOND;
    private static final double BEGINS = 0.87; // share of the frames that came, see judge()
    private static final double GOOD = 0.93; // then all pictures are made
    private static final double BAD = 0.88; // and then half as many: two pictures missing several times a second are worse to look at
    private static final double WORST = 0.5; // that one second counts, so that the game may stand still once
    private static final int COUNTED = 4; // frames that one long frame counts as missing: a fast game may stand still twice in a row
    private static final int STANDS = 6; // frames. What takes longer than these is no measure of what a picture costs
    private static final long TRIED_AGAIN = 10 * SECOND; // for all of them, after so long. Twice as long after each time that did not last
    private static final long TRIED_AT_MOST = 160 * SECOND;
    private static final long LASTED = 60 * SECOND;
    private static final long SPIN = 500_000;
    private static final long ENCODER_MS = 8000; // to begin
    private static final List<String> BY_CARD = List.of("h264_nvenc", "-preset", "p4", "-tune", "ll", "-rc", "vbr", "-cq", "23", "-b:v", "0", "-zerolatency", "1", "-delay", "0", "-no-scenecut", "1");
    private static final List<String> BY_PROCESSOR = List.of("libx264", "-preset", "veryfast", "-tune", "zerolatency", "-crf", "21", "-threads", "3");

    private static final long LINGERS_MS = 5000; // on the graphics card: a page that lost its line comes back in this time
    private static final long AGAIN_MS = 10_000; // when it could not go back

    private record Shot(byte[] pixels, long at, long tick) {}

    /** A picture where the graphics card put it. */
    private record Mapped(GpuBuffer buffer, GpuBuffer.MappedView view, long at, long tick) {}

    private record Way(long n, long sent) {}

    private static volatile Video video;
    private static volatile Video next; // waits for the graphics card
    // of the game's thread
    private static final AtomicInteger fetching = new AtomicInteger(); // threads that may still read what the card wrote
    private static long needed; // the card, last
    private static long failed;
    static final List<JsonObject> changes = new ArrayList<>(); // for the checks: how each went

    static boolean on() {
        return video != null;
    }

    /** Whether somebody waits for the first picture. */
    static boolean waits() {
        return next != null;
    }

    /** Each frame: sees to it that the game is on the graphics card while there is a video, and only then. */
    static void settle() {
        Video waiting = next;
        if (waiting != null && waiting.over) next = waiting = null;
        if (waiting != null) waiting.heard = System.currentTimeMillis();
        if (waiting != null && waiting.ready && (!Drawing.NO_DISPLAY || Change.onCard() && !Change.busy())) {
            next = null;
            waiting.begin();
        }
        if (!Drawing.NO_DISPLAY || Change.BEGAN_THERE || Change.busy()) return;
        long now = System.currentTimeMillis();
        boolean wanted = video != null || next != null;
        if (wanted) needed = now;
        if (wanted == Change.onCard()) return;
        if (!wanted && (now - needed < LINGERS_MS || now - failed < AGAIN_MS || fetching.get() > 0)) return;
        Change.wish(wanted, took -> {
            if (changes.size() < 100) changes.add(took);
            if (!took.has("failed")) return;
            failed = System.currentTimeMillis();
            if (wanted && next != null) next.stop();
        });
    }

    private void begin() {
        if (video != null) video.stop();
        heard = System.currentTimeMillis();
        slot = due = judged = System.nanoTime();
        video = this;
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
    private volatile Process ffmpeg;
    private volatile boolean ready; // the encoder has given a first picture
    private String encoder;
    private DataInputStream encoded;
    private byte[] head = new byte[0]; // what a decoder has to know before a key picture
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
    private final long full; // from one picture to the next, if the game and the encoder can
    private long every;
    private long slot; // when this frame should have begun
    private long due;
    private boolean shows;
    private long judged;
    private int frames;
    private int lost;
    private long drew; // when the frame of a picture began
    private long work; // of these frames, since it was judged
    private int drawn;
    private double came = BEGINS;
    private long tries;
    private long waits = TRIED_AGAIN / 2;
    private long since = System.nanoTime(); // all pictures are made

    private Video(int port, int width, int height, int fps, boolean by_card) {
        this.width = width;
        this.height = height;
        size = 4 * width * height;
        full = SECOND / fps;
        every = full > SECOND / 31 ? full : 2 * full;
        for (int i = 0; i < SPARE; i++) spare.add(new byte[size]); // the most that can go wrong, so it comes first
        try {
            socket = new Socket(InetAddress.getLoopbackAddress(), port);
            socket.setTcpNoDelay(true);
        } catch (IOException e) {
            throw new UncheckedIOException("no video: " + e.getMessage(), e);
        }
        fetching.incrementAndGet();
        thread("fetch", this::fetch);
        thread("got", this::listen);
        thread("out", () -> {
            if (open(by_card ? List.of(BY_CARD, BY_PROCESSOR) : List.of(BY_PROCESSOR), fps)) send();
            else stop();
        });
    }

    /** Starts the first encoder that works. That of the card stands still for up to a second at first, so it gets a black picture nobody sees. */
    private boolean open(List<List<String>> encoders, int fps) {
        String rate = String.valueOf(fps);
        for (List<String> options : encoders) {
            // No picture needs a later one or comes in another order, and a key picture is short enough for a thin line. The FLV around
            // each picture says how long it is. Without that one would have to wait for the next to know
            List<String> command = new ArrayList<>(List.of("ffmpeg", "-loglevel", "error", "-probesize", "32", "-analyzeduration", "0", "-use_wallclock_as_timestamps", "1",
                "-f", "rawvideo", "-pix_fmt", "rgba", "-s", width + "x" + height, "-framerate", rate, "-i", "pipe:0",
                "-vf", "vflip,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-fps_mode", "passthrough", "-c:v"));
            command.addAll(options);
            // the first after the black one is a key picture too, and then one each second
            command.addAll(List.of("-maxrate", "8M", "-bufsize", "2M", "-bf", "0", "-g", String.valueOf(2 * fps), "-force_key_frames", "expr:if(lt(n,2),1,gte(t,prev_forced_t+1))", "-forced-idr", "1",
                "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-flvflags", "no_duration_filesize", "-flush_packets", "1", "-f", "flv", "pipe:1"));
            Process process = null;
            try {
                process = new ProcessBuilder(command).start();
                ffmpeg = process;
                Process begun = process;
                thread("says", () -> watch(begun));
                // it must not hold on to this video: many opened and closed at once would fill the memory of the game
                AtomicBoolean gave = new AtomicBoolean();
                CompletableFuture.delayedExecutor(ENCODER_MS, TimeUnit.MILLISECONDS).execute(() -> { if (!gave.get()) begun.destroyForcibly(); });
                process.getOutputStream().write(new byte[size]);
                process.getOutputStream().flush();
                encoded = new DataInputStream(new BufferedInputStream(process.getInputStream(), 1 << 16));
                encoded.skipNBytes(13); // the head of the file
                tag();
                if (over) break;
                gave.set(true);
                encoder = options.getFirst();
                ready = true;
                thread("in", this::write);
                return true;
            } catch (IOException e) {
                if (over) break;
            }
            if (process != null) process.destroyForcibly();
        }
        if (ffmpeg != null) ffmpeg.destroyForcibly();
        return false;
    }

    private static void thread(String name, Runnable work) {
        Thread thread = new Thread(work, "mindcraft-dev-video-" + name);
        thread.setDaemon(true);
        thread.start();
    }

    /** From any thread, and the game does not wait for anything of it. */
    static void start(JsonObject request) {
        Video fresh = new Video(request.get("port").getAsInt(), request.get("width").getAsInt() & ~1, request.get("height").getAsInt() & ~1,
            Math.clamp(request.get("fps").getAsInt(), 1, 60), request.has("by_card") && request.get("by_card").getAsBoolean());
        Minecraft.getInstance().execute(() -> {
            if (video != null) video.stop();
            if (next != null) next.stop();
            next = fresh;
        });
    }

    /** Ends it. From any thread, more than once does no harm. */
    private void stop() {
        if (over) return;
        over = true;
        Process process = ffmpeg;
        if (process != null) process.destroy();
        try {
            socket.close();
        } catch (IOException ignored) { } // it is closed
        // 80 MB, and its threads take a while to end
        spare.clear();
        shots.clear();
        inside.clear();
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
        judge(now);
        if (slot < due) return false;
        due = slot + every;
        Way oldest = on_the_way.peek();
        if (oldest != null && System.currentTimeMillis() - oldest.sent > ON_THE_WAY_MS) {
            return false; // the line is slow, not the game
        }
        shows = true;
        drew = now;
        return true;
    }

    /**
     * The game's own limit counts each frame from when the last one came, so all that is lost by waking up late adds up, and the frames
     * drift. While somebody watches they come on a grid instead, and one that is late is followed by the next in time.
     * @param limit - frames a second, as the game wants it
     * @return whether it waited for the next frame
     */
    public static boolean pace(int limit) {
        Video now = video;
        if (now == null) return false;
        now.await(limit);
        return true;
    }

    private void await(int limit) {
        long step = full * Math.max(1, Math.round((double) SECOND / full / limit));
        long took = System.nanoTime() - drew;
        if (drew != 0 && took < STANDS * step) {
            work += took;
            drawn++;
        }
        drew = 0;
        slot += step;
        frames++;
        long late = System.nanoTime() - slot;
        long left_out = 0;
        // a game that cannot make 60 frames makes one less between two pictures, so that the pictures come evenly
        if (slot < due && late > step / 2) left_out = 1;
        // one after the other when it is only a little too slow: one picture missing is hardly seen, two are
        if (late > CATCHES_UP * step) left_out = Math.max(left_out, late / step - 1);
        slot += left_out * step;
        frames += Math.min(left_out, COUNTED);
        lost += Math.min(left_out, COUNTED);
        for (long left; (left = slot - System.nanoTime()) > 0; ) {
            if (left > SPIN) LockSupport.parkNanos(left - SPIN);
            else Thread.onSpinWait();
        }
    }

    /**
     * Half as many pictures at an even pace look better than some left out here and there, and going up and down is worst. So it begins with
     * half, takes all once the frames come well, and goes back only when they have come badly for some seconds.
     */
    private void judge(long now) {
        if (now - judged < JUDGED) return;
        judged = now;
        double share = Math.max(WORST, frames == 0 ? 0 : 1 - (double) lost / frames);
        // with half the pictures the frames in between are cheap. What the others take says whether there is time for all
        if (every != full && drawn > 0) share = Math.min(share, (double) drawn * full / work);
        came += (share - came) / 6;
        frames = lost = drawn = 0;
        work = 0;
        if (full > SECOND / 31) return;
        if (every == full && came < BAD) {
            waits = now - since > LASTED ? TRIED_AGAIN : Math.min(2 * waits, TRIED_AT_MOST);
            tries = now + waits;
            every = 2 * full;
        } else if (every != full && came >= GOOD && now >= tries) {
            every = full;
            since = now;
        }
    }

    /** For the checks: pictures a second it wants to make now, and the share of the frames that came. */
    static JsonObject rate() {
        JsonObject rate = new JsonObject();
        Video now = video;
        if (now == null) return rate;
        rate.addProperty("wants", Math.round((double) SECOND / now.every));
        rate.addProperty("came", Math.round(now.came * 1000) / 1000.0);
        return rate;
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
        if (buffers.isEmpty() || spare.isEmpty()) { // ffmpeg is behind
            lost += every / full;
            return;
        }
        shrink(target);
        GpuBuffer buffer = buffers.poll();
        long at = System.currentTimeMillis() - (System.nanoTime() - slot) / 1_000_000; // when it should have been, so that they are shown evenly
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
        Minecraft.getInstance().execute(fetching::decrementAndGet); // after the last of them was given back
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

    /** An encoder that cannot start says so, and then waits for ever for more pictures. */
    private void watch(Process process) {
        try (BufferedReader said = process.errorReader()) {
            while (said.readLine() != null) if (!ready) process.destroyForcibly();
        } catch (IOException ignored) { } // it is over
    }

    /** Reads what ffmpeg made, FLV, and sends a packet for each picture. */
    private void send() {
        try (DataInputStream closed = encoded; DataOutputStream out = new DataOutputStream(socket.getOutputStream())) {
            long n = 0;
            while (!over) {
                byte[] tag = tag();
                Shot shot = inside.poll();
                if (shot == null) throw new IOException("more pictures than were given");
                boolean key = (tag[0] & 0xf0) == 0x10;
                ByteArrayOutputStream picture = new ByteArrayOutputStream(tag.length + head.length);
                if (key) picture.write(head);
                units(tag, 5, picture);
                JsonObject about = new JsonObject();
                about.addProperty("n", ++n);
                if (n == 1) about.addProperty("encoder", encoder);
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

    /** The next picture. */
    private byte[] tag() throws IOException {
        while (true) {
            int kind = encoded.readUnsignedByte();
            byte[] tag = new byte[encoded.readUnsignedShort() << 8 | encoded.readUnsignedByte()];
            encoded.skipNBytes(7);
            encoded.readFully(tag);
            encoded.skipNBytes(4);
            if (kind != 9 || tag.length < 5) continue;
            if (tag[1] == 0) head = parameters(tag);
            if (tag[1] == 1) return tag;
        }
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
