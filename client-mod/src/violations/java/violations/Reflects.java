package violations;

import net.minecraft.client.Minecraft;

class Reflects {
    void act() throws ReflectiveOperationException {
        Minecraft.getInstance().player.getClass().getMethod("setYRot", float.class).invoke(null, 90f);
    }
}
