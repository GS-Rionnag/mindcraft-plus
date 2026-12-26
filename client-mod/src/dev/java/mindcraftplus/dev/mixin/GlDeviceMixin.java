package mindcraftplus.dev.mixin;

import mindcraftplus.dev.Change;
import mindcraftplus.dev.Drawing;
import org.lwjgl.glfw.GLFW;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.Redirect;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

@Mixin(targets = "com.mojang.blaze3d.opengl.GlDevice")
abstract class GlDeviceMixin {
    @Inject(method = "presentFrame", at = @At("HEAD"), cancellable = true)
    private void mindcraftDev$nothingToShow(CallbackInfo info) {
        if (!Drawing.WINDOWLESS) return;
        Drawing.present();
        info.cancel();
    }

    // a window of no window system takes the largest height it may have as the one it is to have
    @Redirect(method = "<init>", at = @At(value = "INVOKE", target = "Lorg/lwjgl/glfw/GLFW;glfwSetWindowSizeLimits(JIIII)V"))
    private void mindcraftDev$anySize(long window, int least_width, int least_height, int most_width, int most_height) {
        if (!Drawing.NO_DISPLAY) GLFW.glfwSetWindowSizeLimits(window, least_width, least_height, most_width, most_height);
    }

    // for both drivers, since a game may change from one to the other
    @Inject(method = "getUniformOffsetAlignment", at = @At("RETURN"), cancellable = true)
    private void mindcraftDev$forBoth(CallbackInfoReturnable<Integer> info) {
        info.setReturnValue(Change.alignment(info.getReturnValue()));
    }
}
