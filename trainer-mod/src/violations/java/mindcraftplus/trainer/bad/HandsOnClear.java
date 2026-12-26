package mindcraftplus.trainer.bad;


class HandsOnClear { Runnable act(net.minecraft.world.inventory.AbstractContainerMenu menu) { java.util.List<?> slots = menu.slots; return slots::clear; } }
