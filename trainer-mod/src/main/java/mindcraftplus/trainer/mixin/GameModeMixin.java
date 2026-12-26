package mindcraftplus.trainer.mixin;

import mindcraftplus.trainer.Trainer;
import net.minecraft.client.multiplayer.MultiPlayerGameMode;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.world.InteractionHand;
import net.minecraft.world.InteractionResult;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.EntityHitResult;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/** What came of a click: a block placed or a door opened, something eaten, a creature hit. */
@Mixin(MultiPlayerGameMode.class)
abstract class GameModeMixin {
    @Inject(method = "useItemOn", at = @At("RETURN"))
    private void trainer$usedOn(LocalPlayer player, InteractionHand hand, BlockHitResult hit, CallbackInfoReturnable<InteractionResult> info) {
        Trainer.usedOn(hand, hit, info.getReturnValue());
    }

    @Inject(method = "useItem", at = @At("RETURN"))
    private void trainer$used(Player player, InteractionHand hand, CallbackInfoReturnable<InteractionResult> info) {
        Trainer.used(hand, info.getReturnValue());
    }

    @Inject(method = "attack", at = @At("HEAD"))
    private void trainer$hit(Player player, Entity entity, CallbackInfo info) {
        Trainer.touched(entity, true);
    }

    @Inject(method = "interact", at = @At("RETURN"))
    private void trainer$usedOnCreature(Player player, Entity entity, EntityHitResult hit, InteractionHand hand, CallbackInfoReturnable<InteractionResult> info) {
        if (info.getReturnValue().consumesAction()) Trainer.touched(entity, false);
    }
}
