package mindcraftplus.trainer.mixin;

import mindcraftplus.trainer.Trainer;
import net.minecraft.client.gui.Gui;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** The sign that the world is being saved is the one thing the game draws over screens and also after F1. The red dot has to be seen there too. */
@Mixin(Gui.class)
abstract class GuiMixin {
    @Inject(method = "extractSavingIndicator", at = @At("HEAD"))
    private void trainer$draw(GuiGraphicsExtractor graphics, net.minecraft.client.DeltaTracker delta, CallbackInfo info) {
        Trainer.draw(graphics);
    }
}
