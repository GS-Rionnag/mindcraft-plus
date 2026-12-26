package mindcraftplus.dev.mixin;

import com.mojang.blaze3d.vertex.UberGpuBuffer;
import mindcraftplus.dev.Change;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(UberGpuBuffer.class)
abstract class UberGpuBufferMixin {
    @Inject(method = "<init>", at = @At("TAIL"))
    private void mindcraftDev$made(CallbackInfo info) {
        Change.made(this);
    }
}
