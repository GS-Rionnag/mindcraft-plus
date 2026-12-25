package violations;

import net.minecraft.client.Minecraft;
import net.minecraft.network.protocol.game.ServerboundMovePlayerPacket;

class SendsPacket {
    void act() {
        Minecraft.getInstance().getConnection().send(new ServerboundMovePlayerPacket.Rot(0, 0, true, false));
    }
}
