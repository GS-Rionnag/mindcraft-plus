package mindcraftplus.client.mixin;

import mindcraftplus.client.MindcraftClient;
import net.minecraft.client.gui.components.ChatComponent;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** The game writes every chat line to its log file. The mod's own lines are left out of it while the bot sees all. */
@Mixin(ChatComponent.class)
abstract class ChatComponentMixin {
    @Inject(method = "logChatMessage", at = @At("HEAD"), cancellable = true)
    private void mindcraft$log(CallbackInfo info) {
        if (MindcraftClient.unlogged()) info.cancel();
    }
}
