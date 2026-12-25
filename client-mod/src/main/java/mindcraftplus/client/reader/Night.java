package mindcraftplus.client.reader;

import com.google.gson.JsonObject;
import net.minecraft.client.Minecraft;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.core.BlockPos;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.contents.TranslatableContents;

/** What a player knows of the time and of beds: the sky while it is in view, whether they lie in bed, and why the game did not let them. */
public final class Night {
    private static final long DAY = 24000;
    private static final int SHOWN = 60; // ticks a line over the hotbar can be read
    private static final String ABOUT_BEDS = "block.minecraft.bed.";
    private static final String ABOUT_SLEEP = "sleep.";

    private String refusal;
    private int left;

    /** A line the game shows over the hotbar. Only its own lines about beds are kept, never text that others wrote. */
    public void shown(Component message) {
        if (!(message.getContents() instanceof TranslatableContents text)) return;
        if (!text.getKey().startsWith(ABOUT_BEDS) && !text.getKey().startsWith(ABOUT_SLEEP)) return;
        refusal = text.getKey();
        left = SHOWN;
    }

    /** To be called once a tick. Adds sleeping, time (0 to 23999, 0 is six in the morning) and bed_says. */
    public void tick(Minecraft minecraft, JsonObject state) {
        LocalPlayer player = minecraft.player;
        state.addProperty("sleeping", player.isSleeping());
        // under a roof one can only reckon, which is left to whoever asks
        if (minecraft.level.canSeeSky(BlockPos.containing(player.getEyePosition()))) state.addProperty("time", minecraft.level.getDefaultClockTime() % DAY);
        if (left > 0 && left-- > 0) state.addProperty("bed_says", refusal);
    }
}
