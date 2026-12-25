package mindcraftplus.dev.mixin;

import io.netty.channel.ChannelFutureListener;
import mindcraftplus.dev.DevDriver;
import net.minecraft.network.Connection;
import net.minecraft.network.PacketListener;
import net.minecraft.network.protocol.Packet;
import net.minecraft.network.protocol.PacketFlow;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(Connection.class)
abstract class ConnectionMixin {
    @Shadow
    public abstract PacketFlow getReceiving();

    @Shadow
    public abstract void send(Packet<?> packet, ChannelFutureListener listener, boolean flush);

    @Inject(method = "send(Lnet/minecraft/network/protocol/Packet;Lio/netty/channel/ChannelFutureListener;Z)V", at = @At("HEAD"), cancellable = true)
    private void mindcraftDev$sent(Packet<?> packet, ChannelFutureListener listener, boolean flush, CallbackInfo info) {
        if (getReceiving() == PacketFlow.CLIENTBOUND && DevDriver.delay(() -> send(packet, listener, flush))) {
            info.cancel();
            return;
        }
        DevDriver.sent(packet);
    }
}
