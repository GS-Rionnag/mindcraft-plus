package mindcraftplus.trainer.mixin;

import mindcraftplus.trainer.Trainer;
import net.minecraft.client.KeyboardHandler;
import net.minecraft.client.input.KeyEvent;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** Keys only. The handler for typed letters is never looked at. */
@Mixin(value = KeyboardHandler.class, priority = 500)
abstract class KeyboardHandlerMixin {
    @Inject(method = "keyPress", at = @At("HEAD"))
    private void trainer$key(long window, int action, KeyEvent event, CallbackInfo info) {
        Trainer.key(action, event);
    }

    @Inject(method = "keyPress", at = @At("RETURN"))
    private void trainer$taken(CallbackInfo info) {
        Trainer.taken();
    }
}
