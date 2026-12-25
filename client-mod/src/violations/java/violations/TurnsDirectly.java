package violations;

import net.minecraft.client.Minecraft;

class TurnsDirectly {
    void act() {
        Minecraft.getInstance().player.setYRot(90);
    }
}
