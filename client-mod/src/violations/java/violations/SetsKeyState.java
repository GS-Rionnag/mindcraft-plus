package violations;

import net.minecraft.client.Minecraft;

class SetsKeyState {
    void act() {
        Minecraft.getInstance().options.keyUp.setDown(true);
    }
}
