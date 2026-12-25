package mindcraftplus.dev.mixin;

import mindcraftplus.dev.Drawing;
import net.minecraft.client.renderer.chunk.SectionRenderDispatcher;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.Constant;
import org.spongepowered.asm.mixin.injection.ModifyConstant;

/**
 * The game sets aside 128 MB for the shapes of chunks, and 32 MB on the way there, for each of three kinds of them. Without a
 * graphics card that is memory of the machine, a quarter of all a game takes. It makes another buffer when one is full, so
 * small ones do when only a picture is drawn now and then.
 */
@Mixin(SectionRenderDispatcher.class)
abstract class SectionRenderDispatcherMixin {
    private static final int SMALLER = 8;

    @ModifyConstant(method = "lambda$new$0", constant = {@Constant(intValue = 128 << 20), @Constant(intValue = 32 << 20)})
    private static int mindcraftDev$small(int bytes) {
        return Drawing.WINDOWLESS ? bytes / SMALLER : bytes;
    }
}
