package mindcraftplus.dev.mixin;

import com.mojang.blaze3d.platform.GLX;
import mindcraftplus.dev.Drawing;
import org.lwjgl.glfw.GLFW;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

@Mixin(GLX.class)
abstract class GLXMixin {
    @Inject(method = "_initGlfw", at = @At(value = "INVOKE", target = "Lorg/lwjgl/glfw/GLFW;glfwInit()Z"))
    private static void mindcraftDev$noDisplay(CallbackInfoReturnable<?> info) {
        if (Drawing.NO_DISPLAY) GLFW.glfwInitHint(GLFW.GLFW_PLATFORM, GLFW.GLFW_PLATFORM_NULL);
    }
}
