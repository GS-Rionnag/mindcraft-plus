package violations;

import mindcraftplus.client.input.mixin.KeyboardHandlerInvoker;
import net.minecraft.client.Minecraft;
import net.minecraft.client.input.KeyEvent;

class UsesInvokerOutsideInput {
    void act() {
        ((KeyboardHandlerInvoker) Minecraft.getInstance().keyboardHandler).mindcraft$keyPress(0, 1, new KeyEvent(87, 0, 0));
    }
}
