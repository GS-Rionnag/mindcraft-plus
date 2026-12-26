package mindcraftplus.dev;

import com.google.gson.JsonObject;
import com.mojang.blaze3d.buffers.GpuBuffer;
import com.mojang.blaze3d.pipeline.RenderTarget;
import com.mojang.blaze3d.systems.RenderSystem;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.MemoryCacheImageOutputStream;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.renderer.state.WindowRenderState;
import net.minecraft.core.SectionPos;
import org.lwjgl.opengl.GL11;

/**
 * Which frames are drawn. A test game without a window does all a game does in a tick and in a frame: the mouse, what the
 * crosshair is on, screens and what is in them. Only the picture is left out: the shapes of the chunks, what there is to
 * see of the world, and all work for the graphics card. It is made while someone asks for it, by the op "view" or a
 * screenshot. With a window every frame is drawn, and this only takes the pictures that are asked for.
 */
public final class Drawing {
    public static final boolean WINDOWLESS = "1".equals(System.getenv("MINDCRAFT_DEV_WINDOWLESS"));
    /** No screen and no window system either, as on a server: everything is drawn by the processor, and by the graphics card while somebody watches a video. */
    public static final boolean NO_DISPLAY = WINDOWLESS && "1".equals(System.getenv("MINDCRAFT_DEV_NO_DISPLAY"));

    private static final long SECOND = 1_000_000_000L;
    private static final long ASKED = 2 * SECOND; // after the last request it goes on for so long
    private static final long WARM_UP = 3 * SECOND; // at most, until the chunks around have their shapes
    private static final long WARM_UP_STEP = SECOND / 12;
    private static final int SETTLED = 4; // drawn frames in a row in which no chunk was waiting for its shape
    private static final long BEFORE = SECOND / 7; // chunks get their shapes in other threads, so they are started earlier
    private static final double SHARE = 0.2; // of the time may go into pictures at most, or the test they show would suffer
    private static final int LEAST_WIDTH = 160;
    private static final int MOST_WIDTH = 1920;
    private static final float QUALITY = 0.75f;

    private Drawing() {}

    // ---- what is asked for ----

    private record Picture(String jpeg, int width, int height, long number, long taken, long tick) {}

    private static volatile long asked = System.nanoTime() - 10 * SECOND;
    private static volatile int width = 320;
    private static volatile double fps = 1;
    private static volatile Picture latest;
    private static long pictures;

    /** A picture of what the player sees now, or that there is none yet. From any thread, and it waits for nothing. */
    public static void view(JsonObject request, JsonObject answer) {
        width = Math.clamp(request.has("width") ? request.get("width").getAsInt() : 320, LEAST_WIDTH, MOST_WIDTH);
        fps = Math.clamp(request.has("fps") ? request.get("fps").getAsDouble() : 1, 0.1, 30);
        asked = System.nanoTime();
        Picture picture = latest;
        if (picture == null || asked - picture.taken > ASKED + (long) (SECOND / fps)) {
            answer.addProperty("wait", true);
            return;
        }
        answer.addProperty("jpeg", picture.jpeg);
        answer.addProperty("width", picture.width);
        answer.addProperty("height", picture.height);
        answer.addProperty("n", picture.number);
        answer.addProperty("tick", picture.tick);
    }

    private static final List<Runnable> waiting = new ArrayList<>(); // for the next frame that shows everything
    private static boolean telling;

    /** Does something with the picture as soon as there is one. @return false when there is one now, so that the caller can do it itself */
    public static boolean later(Runnable work) {
        if (!WINDOWLESS || telling) return false;
        waiting.add(work);
        return true;
    }

    // ---- each frame ----

    private static int drawn;

    /** How many frames were drawn since this was last asked. They cost time, so a test that was watched ran less evenly. */
    static int count() {
        int count = drawn;
        drawn = 0;
        return count;
    }
    /** What drawing takes of the game's own thread, and fetching the pictures of a video. */
    static final Pace draw_pace = new Pace();
    static final Pace fetch_pace = new Pace();

    private static boolean drawing = true;
    private static boolean shaping = true;
    private static volatile boolean active;
    private static boolean warm;
    private static long activeSince;
    private static long lastNeeded;
    private static long lastDrawn;
    private static long cost; // of a drawn frame, on the whole
    private static long began;
    private static int settled;
    private static boolean shaped;

    private static final Set<SectionPos> shapeless = ConcurrentHashMap.newKeySet();

    /** This part of the world was only looked through, and needs its shape once somebody looks. From any thread. */
    public static void withoutShape(SectionPos section) {
        shapeless.add(section);
    }

    /** A frame begins: decides whether it is drawn. */
    public static void frame() {
        Video.settle();
        Change.step();
        long now = System.nanoTime();
        boolean film = Film.due();
        boolean video = Video.due();
        if (!WINDOWLESS) return;
        if (active && !shapeless.isEmpty()) {
            shapeless.removeIf(section -> {
                Minecraft.getInstance().levelRenderer.setSectionDirty(section.x(), section.y(), section.z());
                return true;
            });
        }
        drawing = shaping = false;
        if (Film.on()) { // the chunks are shaped in every frame, and pictures may take what time they need
            lastNeeded = now;
            active = warm = shaping = true;
            drawing = film || video || !waiting.isEmpty();
            began = 0;
            return;
        }
        boolean viewed = now - asked < ASKED;
        if (viewed || !waiting.isEmpty() || Video.on() || Video.waits()) lastNeeded = now;
        if (now - lastNeeded > ASKED) {
            active = warm = false;
            return;
        }
        if (!active) {
            active = true;
            activeSince = now;
            settled = 0;
        }
        if (!warm && (Minecraft.getInstance().level == null || settled >= SETTLED || now - activeSince > WARM_UP)) warm = true;
        if (Video.on() || Video.waits()) {
            shaping = true; // also while the graphics card gets ready, or the first pictures would have holes
            drawing = video || !waiting.isEmpty();
            began = 0;
            return;
        }
        long every = !warm ? WARM_UP_STEP : !waiting.isEmpty() ? 0 : viewed ? (long) (SECOND / fps) : Long.MAX_VALUE;
        // half a frame early is as near to its time as it can get
        if (waiting.isEmpty()) every = Math.max(every - SECOND / 120, (long) (cost / SHARE));
        long due = lastDrawn + every;
        if (every == Long.MAX_VALUE) return;
        drawing = now >= due;
        shaping = drawing || !shaped && now >= due - BEFORE;
        if (shaping) shaped = !drawing;
        if (drawing) {
            lastDrawn = now;
            began = 0;
        }
    }

    /** Waits for the next frame, if somebody watches a video. */
    public static boolean paced(int limit) {
        return Video.pace(limit);
    }

    /** Whether this frame is drawn. */
    public static boolean on() {
        return drawing;
    }

    /** Whether chunks that changed get their new shapes in this frame. */
    public static boolean shapes() {
        return shaping;
    }

    /** Whether anyone looks, so that what moves in the pictures of blocks has to move. */
    public static boolean active() {
        // while the game changes to the card they would be copied again and again. One that began there does not change, and may be filmed
        return !WINDOWLESS || active && (Change.BEGAN_THERE || !Video.waits() && !Change.busy());
    }

    /**
     * Without a window the picture can be larger than the window would be. Only the drawing is told so: the game, its screens
     * and the mouse keep the size they have, or being watched would change what is tested.
     */
    public static void size(WindowRenderState window) {
        if (!WINDOWLESS || !drawing) return;
        // a film and a video keep one size, or each picture for something else would change it twice
        int times = NO_DISPLAY && !Change.onCard() || !waiting.isEmpty() ? 1 : Video.on() ? Math.ceilDiv(Video.width(), window.width) : warm && !Film.on() ? Math.ceilDiv(width, window.width) : 1;
        window.width *= times;
        window.height *= times;
        window.guiScale *= times;
        RenderTarget target = Minecraft.getInstance().getMainRenderTarget();
        // a change of size in a frame that was not drawn counts too
        window.isResized = target.width != window.width || target.height != window.height;
    }

    public static void begins() {
        began = System.nanoTime();
    }

    /** A frame has been drawn, and is in the main render target. */
    public static void drawn() {
        Minecraft minecraft = Minecraft.getInstance();
        long now = System.nanoTime();
        drawn++;
        Film.drawn(minecraft.getMainRenderTarget());
        Video.drawn(minecraft.getMainRenderTarget());
        if (WINDOWLESS) {
            if (began != 0) {
                cost += (now - began - cost) / 4;
                draw_pace.add(now - began);
            }
            settled = minecraft.level != null && minecraft.levelRenderer.hasRenderedAllSections() ? settled + 1 : 0;
            if (!warm) return;
            if (!waiting.isEmpty()) {
                List<Runnable> all = List.copyOf(waiting);
                waiting.clear();
                telling = true;
                try {
                    all.forEach(Runnable::run);
                } finally {
                    telling = false;
                }
            }
            if (Film.on() || Video.on()) {
                if (now - asked >= ASKED || now - lastDrawn < (long) (SECOND / fps) - SECOND / 120) return;
                lastDrawn = now;
            }
            if (now - asked < ASKED) copy(minecraft.getMainRenderTarget());
        } else if (now - asked < ASKED && now - lastDrawn >= (long) (SECOND / fps) - SECOND / 120) {
            lastDrawn = now;
            copy(minecraft.getMainRenderTarget());
        }
    }

    // ---- pictures ----

    private static GpuBuffer buffer;
    private static boolean copying;
    private static final ExecutorService painter = Executors.newSingleThreadExecutor(work -> {
        Thread thread = new Thread(work, "mindcraft-dev-view");
        thread.setDaemon(true);
        thread.setPriority(Thread.MIN_PRIORITY);
        return thread;
    });

    /** Fetches what was drawn. Only copying the bytes is done in the game's own thread. */
    private static void copy(RenderTarget target) {
        if (copying) return; // slower than asked for
        copying = true;
        int from_width = target.width;
        int from_height = target.height;
        int to_width = width;
        long size = 4L * from_width * from_height;
        if (buffer == null || buffer.size() != size) {
            if (buffer != null) buffer.close();
            buffer = RenderSystem.getDevice().createBuffer(() -> "View", GpuBuffer.USAGE_MAP_READ | GpuBuffer.USAGE_COPY_DST, size);
        }
        long taken = System.nanoTime();
        ClientLevel level = Minecraft.getInstance().level;
        long tick = level == null ? -1 : level.getGameTime(); // of the world, so that it can be laid beside what the bot did
        RenderSystem.getDevice().createCommandEncoder().copyTextureToBuffer(target.getColorTexture(), buffer, 0L, () -> {
            byte[] pixels = new byte[(int) size];
            try (GpuBuffer.MappedView view = RenderSystem.getDevice().createCommandEncoder().mapBuffer(buffer, true, false)) {
                view.data().get(0, pixels);
            }
            painter.execute(() -> {
                try {
                    int to_height = Math.max(1, Math.round((float) to_width * from_height / from_width));
                    byte[] jpeg = jpeg(shrink(pixels, from_width, from_height, to_width, to_height));
                    latest = new Picture(Base64.getEncoder().encodeToString(jpeg), to_width, to_height, ++pictures, taken, tick);
                } catch (IOException impossible) { // it writes to memory
                    throw new IllegalStateException(impossible);
                } finally {
                    Minecraft.getInstance().execute(() -> copying = false);
                }
            });
        }, 0);
    }

    /** From rows of red, green, blue and alpha, the lowest first, to a picture of another size: each point the mean of those it covers. */
    static BufferedImage shrink(byte[] from, int from_width, int from_height, int width, int height) {
        BufferedImage image = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        int[] row = new int[width];
        for (int y = 0; y < height; y++) {
            int top = y * from_height / height;
            int bottom = Math.max(top + 1, (y + 1) * from_height / height);
            for (int x = 0; x < width; x++) {
                int left = x * from_width / width;
                int right = Math.max(left + 1, (x + 1) * from_width / width);
                int red = 0;
                int green = 0;
                int blue = 0;
                for (int v = top; v < bottom; v++) {
                    int at = 4 * ((from_height - 1 - v) * from_width + left);
                    for (int u = left; u < right; u++, at += 4) {
                        red += from[at] & 255;
                        green += from[at + 1] & 255;
                        blue += from[at + 2] & 255;
                    }
                }
                int points = (bottom - top) * (right - left);
                row[x] = red / points << 16 | green / points << 8 | blue / points;
            }
            image.setRGB(0, y, width, 1, row, 0, width);
        }
        return image;
    }

    private static byte[] jpeg(BufferedImage image) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        ImageWriter writer = ImageIO.getImageWritersByFormatName("jpeg").next();
        try (MemoryCacheImageOutputStream out = new MemoryCacheImageOutputStream(bytes)) {
            writer.setOutput(out);
            ImageWriteParam how = writer.getDefaultWriteParam();
            how.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
            how.setCompressionQuality(QUALITY);
            writer.write(null, new IIOImage(image, null, null), how);
        } finally {
            writer.dispose();
        }
        return bytes.toByteArray();
    }

    /** Instead of showing the frame. What was asked of the graphics card is sent there, or its answer would never come. */
    public static void present() {
        GL11.glFlush();
    }
}
