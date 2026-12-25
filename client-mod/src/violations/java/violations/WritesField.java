package violations;

import net.minecraft.client.Minecraft;

class WritesField {
    void act() {
        Minecraft.getInstance().screen = null; // reading this field is allowed
    }
}
