package mindcraftplus.dev.mixin;

import mindcraftplus.dev.Drawing;
import net.minecraft.client.renderer.GameRenderer;
import net.minecraft.client.renderer.state.GameRenderState;
import org.spongepowered.asm.mixin.Final;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(GameRenderer.class)
abstract class GameRendererMixin {
    @Shadow
    @Final
    private GameRenderState gameRenderState;

    @Inject(method = "update", at = @At("HEAD"))
    private void mindcraftDev$frame(CallbackInfo info) {
        Drawing.frame();
    }

    @Inject(method = "extractWindow", at = @At("TAIL"))
    private void mindcraftDev$size(CallbackInfo info) {
        Drawing.size(gameRenderState.windowRenderState);
    }

    @Inject(method = "render", at = @At("HEAD"), cancellable = true)
    private void mindcraftDev$draw(CallbackInfo info) {
        if (Drawing.on()) Drawing.begins();
        else info.cancel();
    }

    @Inject(method = "render", at = @At("TAIL"))
    private void mindcraftDev$drawn(CallbackInfo info) {
        Drawing.drawn();
    }
}
