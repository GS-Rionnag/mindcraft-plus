package mindcraftplus.client.mixin;

import mindcraftplus.client.MindcraftClient;
import net.minecraft.client.KeyboardHandler;
import net.minecraft.client.input.KeyEvent;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(KeyboardHandler.class)
abstract class KeyboardHandlerMixin {
    @Inject(method = "keyPress", at = @At("HEAD"), cancellable = true)
    private void mindcraft$physicalKey(long window, int action, KeyEvent event, CallbackInfo info) {
        if (!MindcraftClient.allowKey(action, event)) info.cancel();
    }
}
