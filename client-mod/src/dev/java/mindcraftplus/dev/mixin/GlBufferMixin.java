package mindcraftplus.dev.mixin;

import com.mojang.blaze3d.opengl.GlBuffer;
import mindcraftplus.dev.Change;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(GlBuffer.class)
abstract class GlBufferMixin {
    @Inject(method = "<init>", at = @At("TAIL"))
    private void mindcraftDev$made(CallbackInfo info) {
        Change.made(this);
    }

    @Inject(method = "close", at = @At("HEAD"))
    private void mindcraftDev$closed(CallbackInfo info) {
        Change.closed(this);
    }
}
