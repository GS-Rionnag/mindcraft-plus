package mindcraftplus.trainer.bad;

import net.minecraft.client.Minecraft;

class ByHandle { Runnable act() { return Minecraft.getInstance()::stop; } }
