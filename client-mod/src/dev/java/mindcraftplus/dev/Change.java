package mindcraftplus.dev;

import com.google.gson.JsonObject;
import com.mojang.blaze3d.buffers.GpuBuffer;
import com.mojang.blaze3d.buffers.GpuBufferSlice;
import com.mojang.blaze3d.opengl.BufferStorage;
import com.mojang.blaze3d.opengl.DirectStateAccess;
import com.mojang.blaze3d.opengl.GlBuffer;
import com.mojang.blaze3d.opengl.GlFence;
import com.mojang.blaze3d.opengl.GlSampler;
import com.mojang.blaze3d.opengl.GlStateManager;
import com.mojang.blaze3d.opengl.GlTexture;
import com.mojang.blaze3d.opengl.GlTextureView;
import com.mojang.blaze3d.opengl.VertexArrayCache;
import com.mojang.blaze3d.pipeline.RenderPipeline;
import com.mojang.blaze3d.shaders.ShaderSource;
import com.mojang.blaze3d.systems.GpuDevice;
import com.mojang.blaze3d.systems.GpuDeviceBackend;
import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.textures.GpuTexture;
import com.mojang.blaze3d.textures.TextureFormat;
import com.mojang.blaze3d.vertex.UberGpuBuffer;
import java.lang.foreign.Arena;
import java.lang.foreign.FunctionDescriptor;
import java.lang.foreign.Linker;
import java.lang.foreign.MemorySegment;
import java.lang.foreign.SymbolLookup;
import java.lang.foreign.ValueLayout;
import java.lang.invoke.MethodHandle;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.ByteBuffer;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.WeakHashMap;
import net.minecraft.client.renderer.MappableRingBuffer;
import org.lwjgl.opengl.ARBDirectStateAccess;
import org.lwjgl.opengl.ARBGetTextureSubImage;
import org.lwjgl.opengl.GL;
import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL13;
import org.lwjgl.opengl.GL14;
import org.lwjgl.opengl.GL20;
import org.lwjgl.opengl.GL30;
import org.lwjgl.opengl.GL32;
import org.lwjgl.opengl.GL33;
import org.lwjgl.opengl.GLCapabilities;
import org.lwjgl.system.MemoryUtil;

/**
 * Lets a running game change from drawing with the processor to drawing with the graphics card, and back. The game keeps the number the
 * driver gave each texture and buffer in one field. A little in each frame, their contents are copied to the other driver and the programs
 * are made there. What changes meanwhile is copied again. When all is there, the numbers are exchanged between two frames, which takes a
 * few milliseconds. The game itself notices nothing. What it had at the processor stays there, so that the way back has less to copy, and
 * nothing stays on the card. If anything fails before the exchange, the game goes on with the driver it has.
 */
public final class Change {
    private static final int ALIGNMENT = 256; // of parts of a buffer, as the graphics card wants it. The processor does with less

    private Change() {}

    // ---- what there is ----

    private static final Set<Object> things = Collections.newSetFromMap(new WeakHashMap<>());
    private static boolean making; // things of our own, whose numbers go to others

    /** A texture, a buffer, a view, a sampler or a fence was made. */
    public static void made(Object thing) {
        if (!Drawing.NO_DISPLAY || BEGAN_THERE || making) return;
        things.add(thing);
        if (tell != null) left.add(thing);
    }

    public static int alignment(int given) {
        return Drawing.NO_DISPLAY ? Math.max(given, ALIGNMENT) : given;
    }

    /** Another game than the usual one, which draws so much that it has the graphics card from its start. It stays there. */
    static final boolean BEGAN_THERE = Drawing.NO_DISPLAY && "1".equals(System.getenv("MINDCRAFT_DEV_CARD"));
    private static boolean on_card = BEGAN_THERE;

    static boolean onCard() {
        return on_card;
    }

    // ---- fields of the game ----

    private static final Map<String, Field> fields = new HashMap<>();

    private static Field field(Class<?> of, String name) {
        return fields.computeIfAbsent(of.getName() + "." + name, key -> {
            try {
                Field field = of.getDeclaredField(name);
                field.setAccessible(true);
                return field;
            } catch (NoSuchFieldException e) {
                throw new IllegalStateException(e);
            }
        });
    }

    @SuppressWarnings("unchecked")
    private static <T> T get(Class<?> of, Object from, String name) {
        try {
            return (T) field(of, name).get(from);
        } catch (IllegalAccessException e) {
            throw new IllegalStateException(e);
        }
    }

    private static void set(Class<?> of, Object to, String name, Object value) {
        try {
            field(of, name).set(to, value);
        } catch (IllegalAccessException e) {
            throw new IllegalStateException(e);
        }
    }

    // ---- the two drivers ----

    private static final Linker linker = Linker.nativeLinker();
    private static final Map<String, MethodHandle> calls = new HashMap<>();
    private static SymbolLookup egl;

    private static synchronized Object egl(String name, Object... arguments) {
        try {
            if (egl == null) egl = SymbolLookup.libraryLookup("libEGL.so.1", Arena.global());
            MethodHandle call = calls.get(name);
            if (call == null) {
                ValueLayout[] takes = new ValueLayout[arguments.length];
                for (int i = 0; i < takes.length; i++) takes[i] = arguments[i] instanceof Integer ? ValueLayout.JAVA_INT : ValueLayout.ADDRESS;
                MemorySegment at = egl.find(name).orElse(null);
                if (at == null) {
                    try (Arena arena = Arena.ofConfined()) {
                        at = (MemorySegment) egl("eglGetProcAddress", arena.allocateFrom(name));
                    }
                }
                boolean number = Set.of("eglInitialize", "eglBindAPI", "eglChooseConfig", "eglMakeCurrent", "eglDestroyContext", "eglTerminate", "eglQueryDevicesEXT", "eglGetError").contains(name);
                call = linker.downcallHandle(at, FunctionDescriptor.of(number ? ValueLayout.JAVA_INT : ValueLayout.ADDRESS, takes));
                calls.put(name, call);
            }
            return call.invokeWithArguments(arguments);
        } catch (Throwable e) {
            throw new IllegalStateException(name + ": " + e, e);
        }
    }

    /** A driver, and what the game has that belongs to it alone. */
    private static final class Side {
        MemorySegment display;
        MemorySegment context;
        MemorySegment draws = MemorySegment.NULL;
        MemorySegment reads = MemorySegment.NULL;
        GLCapabilities can;
        Map<Object, Object> pipelines = new IdentityHashMap<>();
        Map<Object, Object> shaders = new HashMap<>();

        void enter() {
            if ((int) egl("eglMakeCurrent", display, draws, reads, context) != 1) throw new IllegalStateException("the driver was not entered: " + egl("eglGetError"));
            if (can == null) can = GL.createCapabilities();
            else GL.setCapabilities(can);
        }

        void leave() {
            egl("eglMakeCurrent", display, MemorySegment.NULL, MemorySegment.NULL, MemorySegment.NULL);
            GL.setCapabilities(null);
        }
    }

    private static Side processor;
    private static Side card;

    private static Side processorSide() {
        Side side = new Side();
        side.display = (MemorySegment) egl("eglGetCurrentDisplay");
        side.context = (MemorySegment) egl("eglGetCurrentContext");
        side.draws = (MemorySegment) egl("eglGetCurrentSurface", 0x3059);
        side.reads = (MemorySegment) egl("eglGetCurrentSurface", 0x305A);
        return side;
    }

    private static Side cardSide() {
        try (Arena arena = Arena.ofConfined()) {
            MemorySegment devices = arena.allocate(ValueLayout.ADDRESS, 16);
            MemorySegment count = arena.allocate(ValueLayout.JAVA_INT);
            egl("eglQueryDevicesEXT", 16, devices, count);
            for (int i = 0; i < count.get(ValueLayout.JAVA_INT, 0); i++) {
                MemorySegment device = devices.getAtIndex(ValueLayout.ADDRESS, i);
                MemorySegment says = (MemorySegment) egl("eglQueryDeviceStringEXT", device, 0x3055);
                // asked of the others, that of the processor would try to open the card itself, and fail
                if (says.address() == 0 || !says.reinterpret(4096).getString(0).contains("EGL_NV_device_cuda")) continue;
                Side side = new Side();
                side.display = (MemorySegment) egl("eglGetPlatformDisplayEXT", 0x313F, device, MemorySegment.NULL);
                if ((int) egl("eglInitialize", side.display, MemorySegment.NULL, MemorySegment.NULL) != 1) break;
                egl("eglBindAPI", 0x30A2);
                MemorySegment config = arena.allocate(ValueLayout.ADDRESS);
                egl("eglChooseConfig", side.display, arena.allocateFrom(ValueLayout.JAVA_INT, 0x3033, 1, 0x3040, 8, 0x3038), config, 1, count);
                side.context = (MemorySegment) egl("eglCreateContext", side.display, config.get(ValueLayout.ADDRESS, 0), MemorySegment.NULL,
                    arena.allocateFrom(ValueLayout.JAVA_INT, 0x3098, 3, 0x30FB, 3, 0x30FD, 1, 0x3038));
                if (side.context.address() == 0) break;
                return side;
            }
        }
        throw new IllegalStateException("there is no graphics card to change to");
    }

    // ---- the change ----

    /** The number of a thing at each driver, and whether what it holds there is what it holds here. */
    private static final class Twin {
        final int[] ids = {0, 0};
        final ByteBuffer[] mapped = {null, null};
        boolean same; // as the one the game uses now
        int part; // how far the copy of a texture has come: its size and side, and the row there
        long at;
        final List<long[]> parts = new ArrayList<>(); // of a buffer that are to be copied, from one byte to another

        /** Nothing of the copy counts any more. */
        void anew(Object thing) {
            same = false;
            part = 0;
            at = 0;
            parts.clear();
            if (thing instanceof GlBuffer buffer) parts.add(new long[] {0, buffer.size()});
        }

        void done() {
            same = true;
            part = 0;
            at = 0;
            parts.clear();
        }

        void changed(long from, long to) {
            same = false;
            // the shapes of all chunks are in one buffer, and those of a few change all the time
            for (var all = parts.iterator(); all.hasNext();) {
                long[] part = all.next();
                if (part[1] < from || part[0] > to) continue;
                from = Math.min(from, part[0]);
                to = Math.max(to, part[1]);
                all.remove();
            }
            parts.add(new long[] {from, to});
        }
    }

    private static final Map<Object, Twin> twins = new WeakHashMap<>(); // textures and buffers
    // those whose copy is not complete. Looking through all in every frame took longer than the copying
    private static final Set<Object> left = Collections.newSetFromMap(new IdentityHashMap<>());
    private static final long SLICE = 6_000_000; // of a frame, in nanoseconds
    private static final int MOST_ROUNDS = 400; // frames until it is done with what changes in every frame

    private static boolean wish;
    private static java.util.function.Consumer<JsonObject> tell;
    private static JsonObject took;
    private static long asked;
    private static int slices;
    private static double longest;
    private static double worked;
    private static volatile Side coming; // made in another thread, since the driver takes a while to open
    private static volatile String failed;
    private static boolean opening;
    // stays for as long as the game: the driver of the card went on writing to the memory of the thread that opened it, and
    // the game crashed when that had ended
    private static final java.util.concurrent.ExecutorService opener = java.util.concurrent.Executors.newSingleThreadExecutor(work -> {
        Thread thread = new Thread(work, "mindcraft-dev-card");
        thread.setDaemon(true);
        return thread;
    });
    private static List<Object> programs;

    /** What a thing holds has changed, or will in a moment. */
    public static void changed(Object thing) {
        if (tell == null && !on_card) return;
        Twin twin = twins.get(thing);
        if (twin == null) return;
        twin.anew(thing);
        left.add(thing);
    }

    /** Only a part of a buffer has. */
    public static void changed(GpuBufferSlice slice) {
        if (tell == null && !on_card) return;
        Twin twin = twins.get(slice.buffer());
        if (twin == null) return;
        twin.changed(slice.offset(), slice.offset() + slice.length());
        left.add(slice.buffer());
    }

    static boolean busy() {
        return tell != null;
    }

    /** In the game's thread. @param then - is told how it went */
    static void wish(boolean card, java.util.function.Consumer<JsonObject> then) {
        if (tell != null) throw new IllegalStateException("it is changing already");
        took = new JsonObject();
        if (card == on_card) {
            then.accept(took);
            return;
        }
        wish = card;
        asked = System.nanoTime();
        slices = 0;
        longest = worked = copying = compiling = 0;
        programs = null;
        opening = false;
        left.addAll(things);
        tell = then;
    }

    /** Between two frames: a little of the work, and the change when all is ready. */
    static void step() {
        if (tell == null) return;
        long began = System.nanoTime();
        try {
            if (wish && card == null) {
                if (!opening) {
                    opening = true;
                    failed = null;
                    coming = null;
                    opener.execute(() -> {
                        try {
                            Side side = cardSide();
                            processorSide(); // only so that these calls are ready: making them so takes a while
                            side.enter();
                            warm();
                            side.leave();
                            coming = side;
                        } catch (RuntimeException | Error e) {
                            failed = String.valueOf(e.getMessage());
                        }
                    });
                }
                if (failed != null) throw new IllegalStateException(failed);
                if (coming == null) return;
                card = coming;
                took.addProperty("opened_after", ms(began - asked));
            }
            if (processor == null) {
                processor = processorSide();
                processor.can = GL.getCapabilities();
            }
            boolean ready = slices > MOST_ROUNDS || work(began + SLICE);
            double slice = ms(System.nanoTime() - began);
            slices++;
            worked += slice;
            longest = Math.max(longest, slice);
            if (!ready) return;
            began = System.nanoTime();
            change();
            took.addProperty("stood_still", ms(System.nanoTime() - began));
            took.addProperty("slices", slices);
            took.addProperty("longest_slice", longest);
            took.addProperty("worked", worked);
            took.addProperty("copying", copying);
            took.addProperty("compiling", compiling);
            took.addProperty("things", twins.size());
            took.addProperty("after", ms(System.nanoTime() - asked));
            took.addProperty("error", GL11.glGetError());
            took.addProperty("draws", GL11.glGetString(GL11.GL_RENDERER));
        } catch (RuntimeException e) {
            took.addProperty("failed", String.valueOf(e));
            e.printStackTrace();
            twins.forEach((thing, twin) -> { if (!twin.same) twin.anew(thing); });
            if (!on_card && card != null) giveBack();
        }
        var told = tell;
        tell = null;
        told.accept(took);
    }

    /** The first program and the first texture of a driver take far longer than the next ones. */
    private static void warm() {
        int[] shaders = {GL20.glCreateShader(GL20.GL_VERTEX_SHADER), GL20.glCreateShader(GL20.GL_FRAGMENT_SHADER)};
        GL20.glShaderSource(shaders[0], "#version 330 core\nvoid main() { gl_Position = vec4(0.0); }");
        GL20.glShaderSource(shaders[1], "#version 330 core\nuniform sampler2D a; out vec4 b; void main() { b = texture(a, vec2(0.5)); }");
        int program = GL20.glCreateProgram();
        for (int shader : shaders) {
            GL20.glCompileShader(shader);
            GL20.glAttachShader(program, shader);
        }
        GL20.glLinkProgram(program);
        GL20.glGetProgrami(program, GL20.GL_LINK_STATUS);
        GL20.glDeleteProgram(program);
        for (int shader : shaders) GL20.glDeleteShader(shader);
        int texture = GL11.glGenTextures();
        GL11.glBindTexture(GL11.GL_TEXTURE_2D, texture);
        GL11.glTexImage2D(GL11.GL_TEXTURE_2D, 0, GL11.GL_RGBA8, 16, 16, 0, GL11.GL_RGBA, GL11.GL_UNSIGNED_BYTE, (ByteBuffer) null);
        GL11.glDeleteTextures(texture);
        GL11.glFinish();
    }

    private static double ms(long nanos) {
        return Math.round(nanos / 1e4) / 100.0;
    }

    private static Side here() {
        return on_card ? card : processor;
    }

    private static Side there() {
        return on_card ? processor : card;
    }

    private static boolean gone(Object thing) {
        return thing instanceof GlTexture texture ? texture.isClosed() && (int) get(GlTexture.class, texture, "views") == 0 : ((GlBuffer) thing).isClosed();
    }

    /** A part of a thing on its way: rows of a texture, or bytes of a buffer. */
    private record Piece(Object thing, Twin twin, int part, long at, int count, ByteBuffer content, boolean last) {}

    private static final int PIECE = 1 << 20; // so that no texture takes longer than a slice
    private static final int STAGE = 8 << 20;
    private static ByteBuffer stage; // for what is on its way. New memory for each would cost more than the copying

    /** Copies things and makes programs until the time is over. @return whether all is done */
    private static boolean work(long until) {
        int from = on_card ? 1 : 0;
        Set<Object> rewritten = Collections.newSetFromMap(new IdentityHashMap<>());
        for (Object thing : things) if (thing instanceof UberGpuBuffer<?> chunks) rewritten.addAll(List.of(ring(chunks)));
        for (Object thing : List.copyOf(left)) {
            if (!(thing instanceof GlTexture || thing instanceof GlBuffer)) {
                left.remove(thing);
                continue;
            }
            if (gone(thing)) {
                things.remove(thing);
                left.remove(thing);
                continue;
            }
            Twin twin = twins.get(thing);
            if (twin == null) {
                twins.put(thing, twin = new Twin());
                twin.anew(thing);
                twin.ids[from] = id(thing);
                twin.mapped[from] = thing instanceof GlBuffer ? get(GlBuffer.class, thing, "persistentBuffer") : null;
            }
            // chunks on their way are taken along at the change
            if (twin.ids[1 - from] != 0 && (rewritten.contains(thing) || drawnAnew(thing))) twin.done();
            if (twin.same) left.remove(thing);
        }
        ArrayDeque<Object> next = new ArrayDeque<>(left);
        if (stage == null) stage = MemoryUtil.memAlloc(STAGE);
        while (!next.isEmpty() && System.nanoTime() < until) {
            long began = System.nanoTime();
            // as many as fit are taken along at once, since each change of the driver takes time too. Half of the time is for writing them
            long half = until == Long.MAX_VALUE ? until : began + (until - began) / 2;
            stage.clear();
            List<Piece> pieces = new ArrayList<>();
            clean();
            int had = -1;
            while (!next.isEmpty() && stage.remaining() >= PIECE && pieces.size() != had && System.nanoTime() < half) {
                had = pieces.size();
                Object thing = next.getLast();
                Twin twin = twins.get(thing);
                boolean empty = rewritten.contains(thing) || drawnAnew(thing);
                if (empty) pieces.add(new Piece(thing, twin, -1, 0, 0, null, true));
                else if (read(thing, twin, pieces)) continue;
                next.removeLast();
                left.remove(thing);
            }
            clean();
            there().enter();
            clean();
            making = true;
            try {
                for (Piece piece : pieces) {
                    write(piece, 1 - from);
                    if (piece.content != null) moved += piece.content.capacity();
                }
                int error = GL11.glGetError();
                if (error != 0) throw new IllegalStateException("the other driver did not take a copy: " + error);
            } finally {
                making = false;
                clean();
                here().enter();
            }
            copying += ms(System.nanoTime() - began);
        }
        if (!next.isEmpty()) return false;
        long began = System.nanoTime();
        boolean ready = programs(until);
        compiling += ms(System.nanoTime() - began);
        return ready;
    }

    /** Whether every picture draws it from the beginning, as all that is as large as the picture. */
    private static boolean drawnAnew(Object thing) {
        if (!(thing instanceof GlTexture texture)) return false;
        if (texture.getFormat() == TextureFormat.DEPTH32) return true;
        var picture = net.minecraft.client.Minecraft.getInstance().getMainRenderTarget();
        return (texture.usage() & GpuTexture.USAGE_RENDER_ATTACHMENT) != 0 && texture.getWidth(0) == picture.width && texture.getHeight(0) == picture.height;
    }

    private static long moved;
    private static double copying;
    private static double compiling;

    /** The buffers in which chunks are on their way to the graphics card. */
    private static Object[] ring(UberGpuBuffer<?> chunks) {
        Object staging = get(UberGpuBuffer.class, chunks, "stagingBuffer");
        if (!staging.getClass().getSimpleName().equals("MappedStagingBuffer")) return new Object[0];
        return get(MappableRingBuffer.class, get(staging.getClass(), staging, "mappableRingBuffer"), "buffers");
    }

    private static boolean programs(long until) {
        GpuDeviceBackend device = get(GpuDevice.class, RenderSystem.getDevice(), "backend");
        Map<Object, Object> pipelines = get(device.getClass(), device, "pipelineCache");
        Side to = there();
        if (programs == null) programs = new ArrayList<>(pipelines.keySet());
        programs.removeIf(to.pipelines::containsKey);
        if (programs.isEmpty()) return true;
        if (System.nanoTime() >= until) return false;
        clean();
        exchange(device, here(), to);
        to.enter();
        clean();
        try {
            ShaderSource source = get(device.getClass(), device, "defaultShaderSource");
            do {
                device.precompilePipeline((RenderPipeline) programs.removeLast(), source);
            } while (!programs.isEmpty() && System.nanoTime() < until);
            clean();
        } finally {
            exchange(device, to, here());
            here().enter();
        }
        return programs.isEmpty();
    }

    /** The programs of one driver are put away, and those of the other taken out. */
    private static void exchange(GpuDeviceBackend device, Side from, Side to) {
        Map<Object, Object> pipelines = get(device.getClass(), device, "pipelineCache");
        Map<Object, Object> shaders = get(device.getClass(), device, "shaderCache");
        from.pipelines = new IdentityHashMap<>(pipelines);
        from.shaders = new HashMap<>(shaders);
        pipelines.clear();
        pipelines.putAll(to.pipelines);
        shaders.clear();
        shaders.putAll(to.shaders);
    }

    /** What stops the game: what changed in the last frame is copied, and all numbers are exchanged. */
    private static void change() {
        GpuDeviceBackend device = get(GpuDevice.class, RenderSystem.getDevice(), "backend");
        Class<?> device_class = device.getClass();
        JsonObject parts = new JsonObject(); // how long each took
        took.add("parts", parts);
        long began = System.nanoTime();
        // only for pictures being fetched. Else nobody waits for the card, which may be busy with others for 30 ms
        if (!((java.util.Collection<?>) get(RenderSystem.class, null, "PENDING_FENCES")).isEmpty()) {
            GL11.glFinish();
            RenderSystem.executePendingTasks();
        }
        moved = 0;
        for (Object thing : List.copyOf(things)) if (thing instanceof GlFence fence) fence.close(); // all is done, so nobody has to wait any more
        left.addAll(things); // nothing may be forgotten now
        work(Long.MAX_VALUE);
        parts.addProperty("bytes", moved);
        parts.addProperty("copied", ms(System.nanoTime() - began));
        clean();
        int from = on_card ? 1 : 0;
        for (Object thing : things) {
            if (thing instanceof GlTexture) forgetFrames(GlTexture.class, thing);
            if (thing instanceof GlTextureView view && !view.isClosed()) forgetFrames(GlTextureView.class, thing);
        }
        GL11.glFlush();
        Map<UberGpuBuffer<?>, ByteBuffer> staged = new IdentityHashMap<>();
        for (Object thing : things) {
            if (!(thing instanceof UberGpuBuffer<?> chunks) || ring(chunks).length == 0) continue;
            Object staging = get(UberGpuBuffer.class, chunks, "stagingBuffer");
            int used = get(UberGpuBuffer.class, chunks, "stagingBufferUsedSize");
            ByteBuffer waiting = MemoryUtil.memAlloc(Math.max(1, used));
            MemoryUtil.memCopy(((ByteBuffer) get(staging.getClass(), staging, "currentBuffer")).duplicate().position(0).limit(used), waiting);
            staged.put(chunks, waiting);
        }
        parts.addProperty("put_aside", ms(System.nanoTime() - began));
        Side old = here();
        Side to = there();
        // all that can fail comes first. Then nothing of the game has changed yet, and it goes on with the driver it has
        Map<GlSampler, Integer> samplers = new IdentityHashMap<>();
        int[] frames = new int[2];
        VertexArrayCache arrays;
        making = true;
        try {
            to.enter();
            clean();
            for (Object thing : things) {
                if (!(thing instanceof GlSampler is) || is.isClosed()) continue;
                samplers.put(is, new GlSampler(is.getAddressModeU(), is.getAddressModeV(), is.getMinFilter(), is.getMagFilter(), is.getMaxAnisotropy(), is.getMaxLod()).getId());
            }
            GL11.glEnable(GL32.GL_TEXTURE_CUBE_MAP_SEAMLESS);
            for (int i = 0; i < 2; i++) frames[i] = ARBDirectStateAccess.glCreateFramebuffers();
            arrays = VertexArrayCache.create(to.can, get(device_class, device, "debugLabels"), new HashSet<>());
            int error = GL11.glGetError();
            if (error != 0) throw new IllegalStateException("the other driver could not take over: " + error);
        } catch (RuntimeException e) {
            old.enter();
            clean();
            staged.values().forEach(MemoryUtil::memFree);
            throw e;
        } finally {
            making = false;
        }
        parts.addProperty("other_ready", ms(System.nanoTime() - began));
        Object encoder = get(device_class, device, "encoder");
        if (!on_card) { // what the card has goes with its context
            old.enter();
            for (GlSampler sampler : samplers.keySet()) GL33.glDeleteSamplers(sampler.getId());
            GL30.glDeleteFramebuffers((int) get(encoder.getClass(), encoder, "readFbo"));
            GL30.glDeleteFramebuffers((int) get(encoder.getClass(), encoder, "drawFbo"));
            to.enter();
        }
        for (Object thing : things) {
            if (!(thing instanceof GlTexture || thing instanceof GlBuffer)) continue;
            Twin twin = twins.get(thing);
            set(thing.getClass(), thing, thing instanceof GlTexture ? "id" : "handle", twin.ids[1 - from]);
            if (thing instanceof GlBuffer) set(GlBuffer.class, thing, "persistentBuffer", twin.mapped[1 - from]);
        }
        samplers.forEach((sampler, id) -> set(GlSampler.class, sampler, "id", id));
        set(encoder.getClass(), encoder, "readFbo", frames[0]);
        set(encoder.getClass(), encoder, "drawFbo", frames[1]);
        set(encoder.getClass(), encoder, "lastPipeline", null);
        set(encoder.getClass(), encoder, "lastProgram", null);
        set(device_class, device, "vertexArrayCache", arrays);
        exchange(device, old, to);
        on_card = !on_card;
        parts.addProperty("exchanged", ms(System.nanoTime() - began));
        staged.forEach((chunks, waiting) -> {
            Object staging = get(UberGpuBuffer.class, chunks, "stagingBuffer");
            GpuBuffer.MappedView view = RenderSystem.getDevice().createCommandEncoder().mapBuffer((GpuBuffer) get(staging.getClass(), staging, "currentGPUBuffer"), false, true);
            set(staging.getClass(), staging, "currentMappedView", view);
            set(staging.getClass(), staging, "currentBuffer", view.data());
            MemoryUtil.memCopy(waiting.clear().limit(get(UberGpuBuffer.class, chunks, "stagingBufferUsedSize")), view.data());
            MemoryUtil.memFree(waiting);
        });
        if (!on_card) {
            giveBack();
        }
    }

    /** The card gets back all it gave. */
    private static void giveBack() {
        Side old = card;
        opener.execute(() -> egl("eglDestroyContext", old.display, old.context)); // takes up to 25 ms
        card = null;
        twins.forEach((thing, twin) -> {
            twin.ids[1] = 0;
            twin.mapped[1] = null;
            twin.anew(thing);
        });
    }

    /** A thing of the game is thrown away: its twin goes too. */
    public static void closed(Object thing) {
        Twin twin = twins.remove(thing);
        things.remove(thing);
        left.remove(thing);
        int other = twin == null ? 0 : twin.ids[on_card ? 0 : 1];
        if (other == 0) return;
        there().enter();
        if (thing instanceof GlTexture) GL11.glDeleteTextures(other);
        else org.lwjgl.opengl.GL15.glDeleteBuffers(other);
        here().enter();
    }

    private static int id(Object thing) {
        return thing instanceof GlTexture texture ? texture.glId() : (int) get(GlBuffer.class, thing, "handle");
    }

    /** The framebuffers a texture has for itself are made again when they are needed. */
    private static void forgetFrames(Class<?> of, Object thing) {
        int first = get(of, thing, "firstFboId");
        if (first != -1 && !on_card) GL30.glDeleteFramebuffers(first);
        it.unimi.dsi.fastutil.ints.Int2IntMap more = get(of, thing, "fboCache");
        if (more != null && !on_card) more.values().forEach(GL30::glDeleteFramebuffers);
        set(of, thing, "firstFboId", -1);
        set(of, thing, "firstFboDepthId", -1);
        set(of, thing, "fboCache", null);
    }

    private static boolean cube(GlTexture texture) {
        return (texture.usage() & GpuTexture.USAGE_CUBEMAP_COMPATIBLE) != 0;
    }

    private static int external(TextureFormat format) {
        return switch (format) {
            case RGBA8 -> GL11.GL_RGBA;
            case RED8 -> GL11.GL_RED;
            case RED8I -> GL30.GL_RED_INTEGER;
            case DEPTH32 -> GL11.GL_DEPTH_COMPONENT;
        };
    }

    /** Reads the next piece. @return whether there are more */
    private static boolean read(Object thing, Twin twin, List<Piece> pieces) {
        if (thing instanceof GlBuffer buffer) {
            long[] part = twin.parts.getLast();
            int count = (int) (onlyOnce(buffer) ? buffer.size() : Math.min(PIECE, part[1] - part[0]));
            if (count > stage.remaining() && stage.position() > 0) return true; // in the next round
            ByteBuffer content = room(count);
            ARBDirectStateAccess.glGetNamedBufferSubData(id(buffer), part[0], content);
            if (part[0] + count == part[1]) twin.parts.removeLast();
            pieces.add(new Piece(thing, twin, 0, part[0], count, content, twin.parts.isEmpty()));
            part[0] += count;
            return !twin.parts.isEmpty();
        }
        GlTexture texture = (GlTexture) thing;
        int sides = texture.getDepthOrLayers();
        int level = twin.part / sides;
        int width = texture.getWidth(level);
        int height = texture.getHeight(level);
        int row = width * (texture.getFormat() == TextureFormat.RGBA8 ? 4 : 1);
        int rows = (int) Math.min(Math.max(1, PIECE / row), height - twin.at);
        ByteBuffer content = room(rows * row);
        ARBGetTextureSubImage.glGetTextureSubImage(texture.glId(), level, 0, (int) twin.at, twin.part % sides, width, rows, 1, external(texture.getFormat()), GL11.GL_UNSIGNED_BYTE, content);
        boolean last = twin.at + rows == height && twin.part == texture.getMipLevels() * sides - 1;
        pieces.add(new Piece(thing, twin, twin.part, twin.at, rows, content, last));
        twin.at += rows;
        if (twin.at < height) return true;
        twin.at = 0;
        twin.part++;
        return !last;
    }

    /** Whether it can be written only when it is made. */
    private static boolean onlyOnce(GlBuffer buffer) {
        return (buffer.usage() & (GpuBuffer.USAGE_COPY_DST | GpuBuffer.USAGE_MAP_WRITE)) == 0;
    }

    private static ByteBuffer room(int size) {
        if (size > stage.capacity()) {
            MemoryUtil.memFree(stage);
            stage = MemoryUtil.memAlloc(size);
        }
        ByteBuffer part = stage.slice(stage.position(), size);
        stage.position(stage.position() + size);
        return part;
    }

    private static void write(Piece piece, int to) {
        Twin twin = piece.twin;
        GpuDeviceBackend device = get(GpuDevice.class, RenderSystem.getDevice(), "backend");
        if (piece.thing instanceof GlTexture texture) {
            if (twin.ids[to] == 0) {
                twin.ids[to] = ((GlTexture) device.createTexture(texture.getLabel(), texture.usage(), texture.getFormat(), texture.getWidth(0), texture.getHeight(0),
                    texture.getDepthOrLayers(), texture.getMipLevels())).glId();
            }
            int sides = texture.getDepthOrLayers();
            int level = piece.part / sides;
            if (piece.content != null) {
                int width = texture.getWidth(level);
                if (cube(texture)) {
                    // a side at a time, as the game does it. A few rows of all six at once made the driver of the card write
                    // past the end of its own memory
                    GL11.glBindTexture(GL13.GL_TEXTURE_CUBE_MAP, twin.ids[to]);
                    GL11.glTexSubImage2D(GL13.GL_TEXTURE_CUBE_MAP_POSITIVE_X + piece.part % sides, level, 0, (int) piece.at, width, piece.count, external(texture.getFormat()), GL11.GL_UNSIGNED_BYTE, piece.content);
                    GL11.glBindTexture(GL13.GL_TEXTURE_CUBE_MAP, 0);
                } else {
                    ARBDirectStateAccess.glTextureSubImage2D(twin.ids[to], level, 0, (int) piece.at, width, piece.count, external(texture.getFormat()), GL11.GL_UNSIGNED_BYTE, piece.content);
                }
            }
            if (piece.last) twin.done();
            return;
        }
        GlBuffer buffer = (GlBuffer) piece.thing;
        boolean whole = piece.at == 0 && piece.count == buffer.size();
        boolean writes = twin.mapped[to] != null && (buffer.usage() & GpuBuffer.USAGE_MAP_WRITE) != 0;
        boolean takes = (buffer.usage() & GpuBuffer.USAGE_COPY_DST) != 0; // can be written after it is made
        if (piece.at == 0 && twin.ids[to] != 0 && !writes && !takes) {
            org.lwjgl.opengl.GL15.glDeleteBuffers(twin.ids[to]);
            twin.ids[to] = 0;
        }
        if (twin.ids[to] == 0) {
            if (!whole && piece.content != null && !takes && (buffer.usage() & GpuBuffer.USAGE_MAP_WRITE) == 0) throw new IllegalStateException("a large buffer cannot be written in parts: " + buffer.size());
            BufferStorage storage = get(device.getClass(), device, "bufferStorage");
            DirectStateAccess access = get(device.getClass(), device, "directStateAccess");
            GlBuffer fresh = whole ? storage.createBuffer(access, get(GlBuffer.class, buffer, "label"), buffer.usage(), piece.content)
                : storage.createBuffer(access, get(GlBuffer.class, buffer, "label"), buffer.usage(), buffer.size());
            twin.ids[to] = get(GlBuffer.class, fresh, "handle");
            twin.mapped[to] = get(GlBuffer.class, fresh, "persistentBuffer");
            writes = twin.mapped[to] != null && (buffer.usage() & GpuBuffer.USAGE_MAP_WRITE) != 0;
            if (whole) {
                twin.done();
                return;
            }
        }
        if (piece.content != null && writes) {
            MemoryUtil.memCopy(piece.content, twin.mapped[to].duplicate().clear().position((int) piece.at));
            ARBDirectStateAccess.glFlushMappedNamedBufferRange(twin.ids[to], piece.at, piece.count);
        } else if (piece.content != null) {
            ARBDirectStateAccess.glNamedBufferSubData(twin.ids[to], piece.at, piece.content);
        }
        if (piece.last) twin.done();
    }

    /** Brings the driver and what the game believes of it to the same state, that of a new driver. */
    private static void clean() {
        Class<?> state = GlStateManager.class;
        GpuDeviceBackend device = get(GpuDevice.class, RenderSystem.getDevice(), "backend");
        Object encoder = get(device.getClass(), device, "encoder");
        set(encoder.getClass(), encoder, "lastPipeline", null);
        set(encoder.getClass(), encoder, "lastProgram", null);
        Object blend = get(state, null, "BLEND");
        Object depth = get(state, null, "DEPTH");
        Object cull = get(state, null, "CULL");
        Object offset = get(state, null, "POLY_OFFSET");
        Object logic = get(state, null, "COLOR_LOGIC");
        Object scissor = get(state, null, "SCISSOR");
        off(get(blend.getClass(), blend, "mode"), GL11.GL_BLEND);
        set(blend.getClass(), blend, "srcRgb", 1);
        set(blend.getClass(), blend, "dstRgb", 0);
        set(blend.getClass(), blend, "srcAlpha", 1);
        set(blend.getClass(), blend, "dstAlpha", 0);
        GL14.glBlendFuncSeparate(1, 0, 1, 0);
        off(get(depth.getClass(), depth, "mode"), GL11.GL_DEPTH_TEST);
        set(depth.getClass(), depth, "mask", true);
        set(depth.getClass(), depth, "func", GL11.GL_LESS);
        GL11.glDepthMask(true);
        GL11.glDepthFunc(GL11.GL_LESS);
        off(get(cull.getClass(), cull, "enable"), GL11.GL_CULL_FACE);
        off(get(offset.getClass(), offset, "fill"), GL11.GL_POLYGON_OFFSET_FILL);
        set(offset.getClass(), offset, "factor", 0f);
        set(offset.getClass(), offset, "units", 0f);
        GL11.glPolygonOffset(0, 0);
        off(get(logic.getClass(), logic, "enable"), GL11.GL_COLOR_LOGIC_OP);
        set(logic.getClass(), logic, "op", GL11.GL_COPY);
        GL11.glLogicOp(GL11.GL_COPY);
        off(get(scissor.getClass(), scissor, "mode"), GL11.GL_SCISSOR_TEST);
        set(state, null, "COLOR_MASK", 15);
        GL11.glColorMask(true, true, true, true);
        GL11.glPolygonMode(GL11.GL_FRONT_AND_BACK, GL11.GL_FILL);
        Object[] units = get(state, null, "TEXTURES");
        for (int i = units.length - 1; i >= 0; i--) {
            set(units[i].getClass(), units[i], "binding", 0);
            GL13.glActiveTexture(GL13.GL_TEXTURE0 + i);
            GL11.glBindTexture(GL11.GL_TEXTURE_2D, 0);
            GL33.glBindSampler(i, 0);
        }
        set(state, null, "activeTexture", 0);
        GL30.glBindFramebuffer(GL30.GL_FRAMEBUFFER, 0);
        set(state, null, "readFbo", 0);
        set(state, null, "writeFbo", 0);
        GL30.glBindVertexArray(0);
        GL20.glUseProgram(0);
        org.lwjgl.opengl.GL15.glBindBuffer(org.lwjgl.opengl.GL21.GL_PIXEL_PACK_BUFFER, 0);
        org.lwjgl.opengl.GL15.glBindBuffer(org.lwjgl.opengl.GL21.GL_PIXEL_UNPACK_BUFFER, 0);
        org.lwjgl.opengl.GL15.glBindBuffer(org.lwjgl.opengl.GL15.GL_ARRAY_BUFFER, 0);
        // the game leaves these as its last copy had them
        for (int part : new int[] {GL11.GL_PACK_ROW_LENGTH, GL11.GL_PACK_SKIP_ROWS, GL11.GL_PACK_SKIP_PIXELS, GL11.GL_UNPACK_ROW_LENGTH, GL11.GL_UNPACK_SKIP_ROWS, GL11.GL_UNPACK_SKIP_PIXELS}) GL11.glPixelStorei(part, 0);
        GL11.glPixelStorei(GL11.GL_PACK_ALIGNMENT, 1);
        GL11.glPixelStorei(GL11.GL_UNPACK_ALIGNMENT, 1);
    }

    private static void off(Object flag, int what) {
        set(flag.getClass(), flag, "enabled", false);
        GL11.glDisable(what);
    }
}
