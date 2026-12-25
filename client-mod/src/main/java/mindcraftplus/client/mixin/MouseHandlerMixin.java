package mindcraftplus.client.mixin;

import mindcraftplus.client.MindcraftClient;
import net.minecraft.client.MouseHandler;
import net.minecraft.client.input.MouseButtonInfo;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(MouseHandler.class)
abstract class MouseHandlerMixin {
    @Inject(method = "onButton", at = @At("HEAD"), cancellable = true)
    private void mindcraft$physicalButton(long window, MouseButtonInfo button, int action, CallbackInfo info) {
        if (!MindcraftClient.allowButton(action, button)) info.cancel();
    }

    @Inject(method = "onScroll", at = @At("HEAD"), cancellable = true)
    private void mindcraft$physicalScroll(long window, double x, double y, CallbackInfo info) {
        if (!MindcraftClient.allowScroll()) info.cancel();
    }

    @Inject(method = "onMove", at = @At("HEAD"), cancellable = true)
    private void mindcraft$physicalMove(long window, double x, double y, CallbackInfo info) {
        if (!MindcraftClient.allowMove()) info.cancel();
    }

    // grabbing the cursor puts it in the middle of the window, which can arrive as a move nobody made
    @Inject(method = {"grabMouse", "releaseMouse"}, at = @At("HEAD"))
    private void mindcraft$cursorJumps(CallbackInfo info) {
        MindcraftClient.cursorWillJump();
    }

    // once per frame, just before the game turns the player by the mouse movement of that frame
    @Inject(method = "handleAccumulatedMovement", at = @At("HEAD"))
    private void mindcraft$frame(CallbackInfo info) {
        MindcraftClient.frame();
    }
}
