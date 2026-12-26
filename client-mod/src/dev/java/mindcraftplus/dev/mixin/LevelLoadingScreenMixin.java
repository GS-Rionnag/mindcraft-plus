package mindcraftplus.dev.mixin;

import mindcraftplus.dev.Drawing;
import net.minecraft.client.gui.screens.LevelLoadingScreen;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** The map of the chunks on the loading screen took a second of the processor in each start, in frames that are not drawn. */
@Mixin(LevelLoadingScreen.class)
abstract class LevelLoadingScreenMixin {
    @Inject(method = "extractChunksForRendering", at = @At("HEAD"), cancellable = true)
    private static void mindcraftDev$noMap(CallbackInfo info) {
        if (!Drawing.on()) info.cancel();
    }
}
