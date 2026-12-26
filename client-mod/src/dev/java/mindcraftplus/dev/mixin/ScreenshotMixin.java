package mindcraftplus.dev.mixin;

import com.mojang.blaze3d.pipeline.RenderTarget;
import java.io.File;
import java.util.function.Consumer;
import mindcraftplus.dev.Drawing;
import net.minecraft.client.Screenshot;
import net.minecraft.network.chat.Component;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(Screenshot.class)
abstract class ScreenshotMixin {
    // without a window there is no picture yet to take
    @Inject(method = "grab(Ljava/io/File;Ljava/lang/String;Lcom/mojang/blaze3d/pipeline/RenderTarget;ILjava/util/function/Consumer;)V", at = @At("HEAD"), cancellable = true)
    private static void mindcraftDev$drawFirst(File folder, String name, RenderTarget target, int smaller, Consumer<Component> done, CallbackInfo info) {
        if (Drawing.later(() -> Screenshot.grab(folder, name, target, smaller, done))) info.cancel();
    }
}
