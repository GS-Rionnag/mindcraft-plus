package violations;

import java.util.function.Consumer;
import net.minecraft.client.Minecraft;

class TurnsByMethodReference {
    Consumer<Float> act() {
        return Minecraft.getInstance().player::setXRot;
    }
}
