package mindcraftplus.dev.mixin;

import com.mojang.blaze3d.pipeline.RenderTarget;
import mindcraftplus.dev.Drawing;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(RenderTarget.class)
abstract class RenderTargetMixin {
    @Inject(method = "blitToScreen", at = @At("HEAD"), cancellable = true)
    private void mindcraftDev$nowhereToShow(CallbackInfo info) {
        if (Drawing.WINDOWLESS) info.cancel();
    }
}
