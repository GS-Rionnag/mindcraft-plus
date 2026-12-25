package mindcraftplus.client.mixin;

import com.mojang.blaze3d.platform.Window;
import mindcraftplus.client.MindcraftClient;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(Window.class)
abstract class WindowMixin {
    @Inject(method = "onFocus", at = @At("HEAD"))
    private void mindcraft$focusChanged(long window, boolean focused, CallbackInfo info) {
        MindcraftClient.cursorWillJump();
    }
}
