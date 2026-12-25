package violations;

import net.minecraft.client.Minecraft;

class Moves {
    void act() {
        Minecraft.getInstance().player.setDeltaMovement(0, 1, 0);
        Minecraft.getInstance().player.setPos(0, 100, 0);
    }
}
