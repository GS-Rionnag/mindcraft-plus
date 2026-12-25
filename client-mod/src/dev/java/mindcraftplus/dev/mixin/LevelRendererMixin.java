package mindcraftplus.dev.mixin;

import mindcraftplus.dev.Drawing;
import net.minecraft.client.Camera;
import net.minecraft.client.DeltaTracker;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.LevelRenderer;
import net.minecraft.util.Mth;
import net.minecraft.world.entity.Entity;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(LevelRenderer.class)
abstract class LevelRendererMixin {
    @Inject(method = "update", at = @At("HEAD"), cancellable = true)
    private void mindcraftDev$shapes(CallbackInfo info) {
        // while nobody looks it goes on: which parts of the world can be seen into decides which name tags show
        if (Drawing.active() && !Drawing.shapes()) info.cancel();
    }

    @Inject(method = "extractLevel", at = @At("HEAD"), cancellable = true)
    private void mindcraftDev$world(DeltaTracker delta, Camera camera, float partial, CallbackInfo info) {
        if (Drawing.on()) return;
        // what the frame would have told the renderers of entities, which the mod asks for name tags
        Minecraft minecraft = Minecraft.getInstance();
        minecraft.getEntityRenderDispatcher().prepare(camera, minecraft.crosshairPickEntity);
        Entity.setViewScale(Mth.clamp(minecraft.options.getEffectiveRenderDistance() / 8.0, 1.0, 2.5) * minecraft.options.entityDistanceScaling().get());
        info.cancel();
    }
}
