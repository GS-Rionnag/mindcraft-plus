package violations;

import net.minecraft.client.Minecraft;
import net.minecraft.world.entity.Entity;

class Attacks {
    void act(Entity target) {
        Minecraft minecraft = Minecraft.getInstance();
        minecraft.gameMode.attack(minecraft.player, target);
    }
}
