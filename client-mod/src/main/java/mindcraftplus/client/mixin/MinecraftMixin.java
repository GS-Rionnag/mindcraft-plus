package mindcraftplus.client.mixin;

import mindcraftplus.client.MindcraftClient;
import net.minecraft.client.Minecraft;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/** Keeps the game playing while the bot has control and the owner is in another window. */
@Mixin(Minecraft.class)
abstract class MinecraftMixin {
    // the game ignores mouse movement while its window is not active
    @Inject(method = "isWindowActive", at = @At("HEAD"), cancellable = true)
    private void mindcraft$activeForBot(CallbackInfoReturnable<Boolean> info) {
        if (MindcraftClient.botHasControl()) info.setReturnValue(true);
    }

    @Inject(method = "pauseIfInactive", at = @At("HEAD"), cancellable = true)
    private void mindcraft$noPauseForBot(CallbackInfo info) {
        if (MindcraftClient.botHasControl()) info.cancel();
    }
}
