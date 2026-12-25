package mindcraftplus.client.reader;

import com.google.gson.JsonObject;
import net.minecraft.client.Minecraft;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.world.damagesource.DamageSource;
import net.minecraft.world.entity.Entity;

/**
 * What a player notices of being hurt: that it hurt, what it was, and from which side, which the screen shows by how it tilts. Who it was
 * is told only when that one is in view.
 */
public final class Hurt {
    private int count;
    private int before;
    private int ago;
    private LocalPlayer player;
    private JsonObject last = new JsonObject();

    /** To be called once a tick. @return {count, ago: ticks, kind, from: yaw, by: id}, the last two when there is a side, and when it is seen */
    public JsonObject tick(Minecraft minecraft) {
        if (minecraft.player != player) { // came to life again, or into another world
            player = minecraft.player;
            before = 0;
        }
        // it jumps up with every hurt, and counts down after it
        ago++;
        if (player.hurtTime > before) {
            count++;
            ago = 0;
            last = describe();
        }
        before = player.hurtTime;
        last.addProperty("count", count);
        if (count > 0) last.addProperty("ago", ago);
        return last.deepCopy();
    }

    private JsonObject describe() {
        JsonObject hurt = new JsonObject();
        DamageSource source = player.getLastDamageSource();
        if (source == null) return hurt;
        hurt.addProperty("kind", source.getMsgId());
        Entity by = source.getEntity();
        if (source.getSourcePosition() != null || by != null) hurt.addProperty("from", Reader.round(player.getYRot() + player.getHurtDir() - 90));
        if (by != null && by != player && Sight.now().creature(by.getId()) != null) hurt.addProperty("by", by.getId());
        return hurt;
    }
}
