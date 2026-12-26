package mindcraftplus.trainer.bad;


class RemovesByIterator { void act(net.minecraft.world.inventory.AbstractContainerMenu menu) { var each = menu.slots.iterator(); each.next(); each.remove(); } }
