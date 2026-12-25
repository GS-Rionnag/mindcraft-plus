package mindcraftplus.dev.mixin;

import com.mojang.blaze3d.platform.Window;
import mindcraftplus.dev.DevDriver;
import org.lwjgl.glfw.GLFW;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/** Opens the test window behind what the person at this computer is doing, without taking their keyboard. */
@Mixin(Window.class)
abstract class WindowMixin {
    @Inject(method = "createGlfwWindow", at = @At(value = "INVOKE", target = "Lorg/lwjgl/glfw/GLFW;glfwCreateWindow(IILjava/lang/CharSequence;JJ)J"))
    private static void mindcraftDev$inBackground(CallbackInfoReturnable<Long> info) {
        GLFW.glfwWindowHint(GLFW.GLFW_FOCUSED, GLFW.GLFW_FALSE);
        GLFW.glfwWindowHint(GLFW.GLFW_FOCUS_ON_SHOW, GLFW.GLFW_FALSE);
    }

    @Inject(method = "onFocus", at = @At("HEAD"))
    private void mindcraftDev$focusChanged(long window, boolean focused, CallbackInfo info) {
        DevDriver.focusChanged(focused);
    }
}
