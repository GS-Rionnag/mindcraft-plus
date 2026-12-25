package violations;

import net.minecraft.client.KeyMapping;
import org.spongepowered.asm.mixin.Mixin;

@Mixin(KeyMapping.class)
abstract class MixinOverwrites {
    public boolean isDown() {
        return true;
    }
}
