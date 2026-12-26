package mindcraftplus.trainer.mixin;

import net.minecraft.client.gui.screens.inventory.AbstractContainerScreen;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/** Where an inventory is on the screen, so that a place of the mouse can be told as a slot. */
@Mixin(AbstractContainerScreen.class)
public interface ContainerScreenReader {
    @Accessor("leftPos")
    int trainer$left();

    @Accessor("topPos")
    int trainer$top();
}
