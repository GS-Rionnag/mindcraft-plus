package mindcraftplus.dev.mixin;

import mindcraftplus.dev.Playback;
import net.minecraft.client.DeltaTracker;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/** While a recording is played back the frames are the clock, see Playback. */
@Mixin(DeltaTracker.Timer.class)
abstract class DeltaTrackerMixin {
    @Shadow
    private float deltaTicks;
    @Shadow
    private float deltaTickResidual;
    @Shadow
    private long lastMs;

    @Inject(method = "advanceGameTime", at = @At("HEAD"), cancellable = true)
    private void mindcraftDev$counted(long now, CallbackInfoReturnable<Integer> info) {
        if (!Playback.on()) return;
        boolean tick = Playback.step();
        lastMs = now;
        deltaTicks = 1 / 3F;
        deltaTickResidual = Playback.part();
        info.setReturnValue(tick ? 1 : 0);
    }
}
