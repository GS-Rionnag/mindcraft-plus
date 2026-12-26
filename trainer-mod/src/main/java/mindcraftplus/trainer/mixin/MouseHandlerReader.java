package mindcraftplus.trainer.mixin;

import net.minecraft.client.MouseHandler;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/** How far the mouse went since the last picture, by the game's own count. It tells which movements the game took and which it ignored. */
@Mixin(MouseHandler.class)
public interface MouseHandlerReader {
    @Accessor("accumulatedDX")
    double trainer$gatheredX();

    @Accessor("accumulatedDY")
    double trainer$gatheredY();
}
