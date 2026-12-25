package mindcraftplus.client.input.mixin;

import net.minecraft.client.MouseHandler;
import net.minecraft.client.input.MouseButtonInfo;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Invoker;

@Mixin(MouseHandler.class)
public interface MouseHandlerInvoker {
    @Invoker("onButton")
    void mindcraft$onButton(long window, MouseButtonInfo button, int action);

    @Invoker("onMove")
    void mindcraft$onMove(long window, double x, double y);
}
