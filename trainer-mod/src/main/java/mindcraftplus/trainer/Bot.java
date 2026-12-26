package mindcraftplus.trainer;

import mindcraftplus.client.input.InputOut;
import net.fabricmc.loader.api.FabricLoader;

/** Whose hands they are. The bot of client-mod uses the game's own handlers, so its events come by the same way as the person's. */
final class Bot {
    private static final boolean INSTALLED = FabricLoader.getInstance().isModLoaded("mindcraft-client");

    private Bot() { }

    /** Whether the event that is handled right now was made by the bot. */
    static boolean acts() {
        return INSTALLED && InputOut.emitting();
    }
}
