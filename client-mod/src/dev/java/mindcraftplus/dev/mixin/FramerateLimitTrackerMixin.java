package mindcraftplus.dev.mixin;

import com.mojang.blaze3d.platform.FramerateLimitTracker;
import mindcraftplus.dev.Drawing;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/** After a minute without a key or mouse the game holds itself to 30 frames a second, and after ten to 10. Not while somebody watches it. */
@Mixin(FramerateLimitTracker.class)
abstract class FramerateLimitTrackerMixin {
    @Inject(method = "getThrottleReason", at = @At("HEAD"), cancellable = true)
    private void watched(CallbackInfoReturnable<FramerateLimitTracker.FramerateThrottleReason> info) {
        if (Drawing.streams()) info.setReturnValue(FramerateLimitTracker.FramerateThrottleReason.NONE);
    }
}
