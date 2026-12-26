package mindcraftplus.trainer.bad;

import net.minecraft.client.MouseHandler;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;
import org.spongepowered.asm.mixin.gen.Invoker;
import org.spongepowered.asm.mixin.Overwrite;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(MouseHandler.class)
abstract class Shadows {
    @Shadow
    private double accumulatedDX;

    @Inject(method = "onMove", at = @At("HEAD"))
    private void bad(long window, double x, double y, CallbackInfo info) { accumulatedDX = 0; }
}
