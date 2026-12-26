package mindcraftplus.dev.mixin;

import mindcraftplus.client.MindcraftClient;
import mindcraftplus.dev.DevDriver;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** A film shows what a player sees, without the label that says who has control. */
@Mixin(value = MindcraftClient.class, remap = false)
abstract class MindcraftClientMixin {
    @Inject(method = "label", at = @At("HEAD"), cancellable = true)
    private static void mindcraftDev$hideLabel(CallbackInfo info) {
        if (DevDriver.filming()) info.cancel();
    }
}
