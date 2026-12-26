package mindcraftplus.dev.mixin;

import mindcraftplus.dev.Playback;
import net.minecraft.client.Minecraft;
import net.minecraft.client.MouseHandler;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** Where the mouse turns the view for a picture, a recording that is played back does, see Playback. */
@Mixin(MouseHandler.class)
abstract class MouseHandlerMixin {
    @Inject(method = "handleAccumulatedMovement", at = @At("TAIL"))
    private void mindcraftDev$recorded(CallbackInfo info) {
        Playback.turn(Minecraft.getInstance().player);
    }
}
