package violations;

import net.minecraft.client.KeyMapping;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

@Mixin(KeyMapping.class)
abstract class MixinInjectsElsewhere {
    @Inject(method = "isDown", at = @At("HEAD"), cancellable = true)
    private void act(CallbackInfoReturnable<Boolean> info) {
        info.setReturnValue(true);
    }
}
