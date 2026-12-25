package mindcraftplus.dev.mixin;

import mindcraftplus.dev.Drawing;
import net.minecraft.client.renderer.texture.TextureManager;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(TextureManager.class)
abstract class TextureManagerMixin {
    // water, fire and the like, sent to the graphics card anew every tick
    @Inject(method = "tick", at = @At("HEAD"), cancellable = true)
    private void mindcraftDev$nobodyLooks(CallbackInfo info) {
        if (!Drawing.active()) info.cancel();
    }
}
