package mindcraftplus.trainer.mixin;

import mindcraftplus.trainer.Trainer;
import net.minecraft.client.MouseHandler;
import net.minecraft.client.input.MouseButtonInfo;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

// Before client-mod (1000), which may keep an event from the game: then HEAD is reached and RETURN is not
@Mixin(value = MouseHandler.class, priority = 500)
abstract class MouseHandlerMixin {
    @Inject(method = "onMove", at = @At("HEAD"))
    private void trainer$move(long window, double x, double y, CallbackInfo info) {
        Trainer.move(x, y);
    }

    @Inject(method = "onMove", at = @At("RETURN"))
    private void trainer$moved(long window, double x, double y, CallbackInfo info) {
        Trainer.moved();
    }

    @Inject(method = "onButton", at = @At("HEAD"))
    private void trainer$button(long window, MouseButtonInfo button, int action, CallbackInfo info) {
        Trainer.button(button.button(), action);
    }

    @Inject(method = "onScroll", at = @At("HEAD"))
    private void trainer$scroll(long window, double x, double y, CallbackInfo info) {
        Trainer.scroll(x, y);
    }

    @Inject(method = {"onButton", "onScroll"}, at = @At("RETURN"))
    private void trainer$taken(CallbackInfo info) {
        Trainer.taken();
    }

    // once for each picture: the game turns the player by all that the mouse moved since the last one
    @Inject(method = "handleAccumulatedMovement", at = @At("HEAD"))
    private void trainer$turns(CallbackInfo info) {
        Trainer.turns();
    }

    @Inject(method = "handleAccumulatedMovement", at = @At("RETURN"))
    private void trainer$turned(CallbackInfo info) {
        Trainer.turned();
    }
}
