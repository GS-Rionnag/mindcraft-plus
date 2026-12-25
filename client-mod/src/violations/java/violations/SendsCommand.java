package violations;

import net.minecraft.client.Minecraft;

class SendsCommand {
    void act() {
        Minecraft.getInstance().getConnection().sendCommand("tp 0 100 0");
    }
}
