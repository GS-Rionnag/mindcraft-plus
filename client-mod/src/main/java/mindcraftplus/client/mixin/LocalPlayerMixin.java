package mindcraftplus.client.mixin;

import mindcraftplus.client.MindcraftClient;
import net.minecraft.client.player.LocalPlayer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** Only watches when the player asks for a new life, since they may have it before a tick shows that they died. */
@Mixin(LocalPlayer.class)
abstract class LocalPlayerMixin {
    @Inject(method = "respawn", at = @At("HEAD"))
    private void mindcraft$asksForLife(CallbackInfo info) {
        MindcraftClient.asksForLife();
    }
}
