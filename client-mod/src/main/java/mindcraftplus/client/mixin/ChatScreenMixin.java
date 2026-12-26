package mindcraftplus.client.mixin;

import mindcraftplus.client.MindcraftClient;
import net.minecraft.client.gui.screens.ChatScreen;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** Tells text that a click wrote into the chat field from what the owner typed. It only watches. */
@Mixin(ChatScreen.class)
abstract class ChatScreenMixin {
    // only clicks on chat come here. A command suggestion that is picked goes into the field another way
    @Inject(method = "insertText", at = @At("HEAD"))
    private void mindcraft$clicked(String text, boolean replace, CallbackInfo info) {
        MindcraftClient.chatClicked();
    }

    @Inject(method = "onEdited", at = @At("HEAD"))
    private void mindcraft$edited(String text, CallbackInfo info) {
        if (text.isEmpty()) MindcraftClient.chatCleared();
    }

    // a draft is what was left in the field the last time, clicked or typed
    @Inject(method = "<init>(Ljava/lang/String;ZZ)V", at = @At("TAIL"))
    private void mindcraft$opened(String text, boolean draft, boolean closeOnSubmit, CallbackInfo info) {
        if (!draft) MindcraftClient.chatCleared();
    }
}
