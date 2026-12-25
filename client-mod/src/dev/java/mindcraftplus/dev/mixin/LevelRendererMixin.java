package mindcraftplus.dev.mixin;

import mindcraftplus.dev.Drawing;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.renderer.LevelRenderer;
import net.minecraft.core.BlockPos;
import net.minecraft.core.SectionPos;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

@Mixin(LevelRenderer.class)
abstract class LevelRendererMixin {
    @Shadow
    private ClientLevel level;

    @Inject(method = "update", at = @At("HEAD"), cancellable = true)
    private void mindcraftDev$shapes(CallbackInfo info) {
        if (!Drawing.shapes()) info.cancel();
    }

    @Inject(method = "extractLevel", at = @At("HEAD"), cancellable = true)
    private void mindcraftDev$world(CallbackInfo info) {
        if (!Drawing.on()) info.cancel();
    }

    // The player is let into a world when the chunk they stand in can be seen. Its shape is only made with all chunks around it
    @Inject(method = "isSectionCompiledAndVisible", at = @At("HEAD"), cancellable = true)
    private void mindcraftDev$ready(BlockPos at, CallbackInfoReturnable<Boolean> info) {
        if (!Drawing.WINDOWLESS) return;
        int x = SectionPos.blockToSectionCoord(at.getX());
        int z = SectionPos.blockToSectionCoord(at.getZ());
        for (int dx = -1; dx <= 1; dx++) {
            for (int dz = -1; dz <= 1; dz++) {
                if (!level.getChunkSource().hasChunk(x + dx, z + dz)) {
                    info.setReturnValue(false);
                    return;
                }
            }
        }
        info.setReturnValue(true);
    }
}
