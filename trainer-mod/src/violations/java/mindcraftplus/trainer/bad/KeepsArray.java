package mindcraftplus.trainer.bad;


class KeepsArray { net.minecraft.client.KeyMapping[] mine; void act() { mine = net.minecraft.client.Minecraft.getInstance().options.keyMappings; mine[0] = null; } }
