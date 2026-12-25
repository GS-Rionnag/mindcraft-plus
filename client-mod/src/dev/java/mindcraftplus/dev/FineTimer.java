package mindcraftplus.dev;

import java.lang.foreign.Arena;
import java.lang.foreign.FunctionDescriptor;
import java.lang.foreign.Linker;
import java.lang.foreign.MemorySegment;
import java.lang.foreign.SymbolLookup;
import java.lang.foreign.ValueLayout;
import java.lang.invoke.MethodHandle;

/**
 * Windows wakes a program that shows no window up to 15 ms late, unless it asks not to be treated so. The game waits between
 * frames, and had 51 of them a second instead of 60, with ticks between 46 and 63 ms.
 */
final class FineTimer {
    private static final int POWER_THROTTLING = 4; // of PROCESS_INFORMATION_CLASS
    private static final int IGNORE_TIMER_RESOLUTION = 4;

    private FineTimer() {}

    static void keep() {
        if (!Drawing.WINDOWLESS || !System.getProperty("os.name").startsWith("Windows")) return;
        try (Arena arena = Arena.ofConfined()) {
            Linker linker = Linker.nativeLinker();
            SymbolLookup kernel = SymbolLookup.libraryLookup("kernel32", arena);
            MethodHandle self = linker.downcallHandle(kernel.findOrThrow("GetCurrentProcess"), FunctionDescriptor.of(ValueLayout.ADDRESS));
            MethodHandle set = linker.downcallHandle(kernel.findOrThrow("SetProcessInformation"),
                FunctionDescriptor.of(ValueLayout.JAVA_INT, ValueLayout.ADDRESS, ValueLayout.JAVA_INT, ValueLayout.ADDRESS, ValueLayout.JAVA_INT));
            MemorySegment state = arena.allocateFrom(ValueLayout.JAVA_INT, 1, IGNORE_TIMER_RESOLUTION, 0); // version, what is said, and that it is off
            int done = (int) set.invokeExact((MemorySegment) self.invokeExact(), POWER_THROTTLING, state, (int) state.byteSize());
            if (done == 0) System.err.println("Windows did not take the wish for a fine timer, so frames may come unevenly.");
        } catch (Throwable error) {
            throw new IllegalStateException(error);
        }
    }
}
