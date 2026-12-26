package mindcraftplus.client.reader;

import com.google.gson.JsonObject;
import java.util.function.Consumer;
import net.minecraft.client.Minecraft;
import net.minecraft.client.resources.sounds.SoundInstance;
import net.minecraft.client.sounds.SoundEventListener;
import net.minecraft.client.sounds.WeighedSoundEvents;
import net.minecraft.sounds.SoundSource;
import net.minecraft.world.phys.Vec3;

/**
 * Hears the creatures around, as the game's own captions do, and tells Node each one at once. The game calls this when a
 * sound begins, whatever the volume is set to. What is told is only what Heard makes of it: never where the sound was.
 */
public final class Ears implements SoundEventListener {
    private final Consumer<JsonObject> tell;
    private final Heard.Repeats repeats = new Heard.Repeats();
    private boolean listening;

    public Ears(Consumer<JsonObject> tell) {
        this.tell = tell;
    }

    /** Begins to listen, the first time. Call it once the game runs. */
    public void tick(Minecraft minecraft) {
        if (listening) return;
        listening = true;
        minecraft.getSoundManager().addListener(this);
    }

    @Override
    public void onPlaySound(SoundInstance sound, WeighedSoundEvents kind, float range) {
        Minecraft minecraft = Minecraft.getInstance();
        if (minecraft.player == null || minecraft.level == null || kind.getSubtitle() == null) return;
        SoundSource source = sound.getSource();
        if (source != SoundSource.HOSTILE && source != SoundSource.NEUTRAL) return;
        String name = Sight.name(sound.getIdentifier());
        if (!name.startsWith("entity.")) return;
        Vec3 eye = minecraft.player.getEyePosition();
        JsonObject message = Heard.message(name, sound.getX() - eye.x, sound.getY() - eye.y, sound.getZ() - eye.z,
            minecraft.player.getYRot(), sound.getVolume(), range);
        if (message != null && repeats.passes(message, System.nanoTime() / 1_000_000)) tell.accept(message);
    }
}
