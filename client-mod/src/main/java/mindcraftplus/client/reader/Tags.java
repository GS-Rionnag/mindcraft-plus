package mindcraftplus.client.reader;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import net.minecraft.client.Camera;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.entity.EntityRenderDispatcher;
import net.minecraft.client.renderer.entity.state.DisplayEntityRenderState;
import net.minecraft.client.renderer.entity.state.EntityRenderState;
import net.minecraft.client.renderer.entity.state.TextDisplayEntityRenderState;
import net.minecraft.core.BlockPos;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.Style;
import net.minecraft.world.entity.Display;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.phys.Vec3;
import org.joml.Matrix4f;
import org.joml.Quaternionf;
import org.joml.Vector3f;

/**
 * The name tags on the screen, and the signs in the air that servers make of text displays. Which there are is not decided here: the game
 * is asked what it draws of an entity, so that sneaking, teams, distance, F1 and the crosshair count as they do for a person. What is
 * added is only what drawing itself does: the edges of the screen, and what hides a tag that does not show through walls.
 *
 * Of somebody who is only a tag nothing leaves but the text, whose it is, the direction, and the distance as well as the size of letters
 * tells it.
 */
final class Tags {
    private static final int MOST = 50;
    private static final int LONGEST = 200; // Node cuts it further. A server can write a book on one
    private static final double STEP = Math.log(1.1);
    private static final double OVER = 0.5; // blocks from where a tag is attached to the tag
    private static final double PIXEL = 0.025; // blocks
    private static final int LINE = 10; // pixels
    private static final int SEE_THROUGH = 2; // a flag of text displays
    private static final int FAINT = 26; // of 255. The game draws no letters fainter than a tenth

    private Tags() {}

    private record Tag(Entity entity, String text, Vec3 at, boolean sign, boolean hidden, double away) {}

    /** [{id, text, player, type, x, y, z, seen, behind}], players first, then the nearest. The place is that of the tag itself. */
    static JsonArray read(Minecraft minecraft, Sight sight) {
        JsonArray list = new JsonArray();
        EntityRenderDispatcher drawn = minecraft.getEntityRenderDispatcher();
        if (drawn.camera == null) return list; // no frame of this world yet
        Camera camera = minecraft.gameRenderer.getMainCamera();
        Vec3 from = camera.position();
        List<Tag> tags = new ArrayList<>();
        for (Entity entity : sight.level.entitiesForRendering()) {
            if (entity == minecraft.player || !drawn.shouldRender(entity, camera.getCullFrustum(), from.x, from.y, from.z)) continue;
            BlockPos pos = entity.blockPosition();
            // a part of the world that is not drawn, such as a cave one has not looked into
            if (sight.level.isInsideBuildHeight(pos.getY()) && !minecraft.levelRenderer.isSectionCompiledAndVisible(pos)) continue;
            EntityRenderState state = drawn.extractEntity(entity, 1);
            Tag tag = state instanceof TextDisplayEntityRenderState sign ? sign(sight, entity, sign) : tag(sight, entity, state);
            if (tag != null) tags.add(tag);
        }
        // people before signs: a hall full of those must not hide whom it follows
        tags.sort(Comparator.comparing((Tag tag) -> !(tag.entity instanceof Player)).thenComparingDouble(Tag::away));
        for (Tag tag : tags.subList(0, Math.min(MOST, tags.size()))) list.add(describe(sight, tag));
        return list;
    }

    private static Tag tag(Sight sight, Entity entity, EntityRenderState state) {
        if (state.nameTag == null || state.nameTagAttachment == null) return null;
        if (state instanceof DisplayEntityRenderState empty && (empty.renderState == null || !empty.hasSubState())) return null; // without its block or item no name is drawn
        Vec3 at = entity.position().add(state.nameTagAttachment).add(0, OVER, 0);
        return shown(sight, entity, readable(state.nameTag), at, false, !state.isDiscrete);
    }

    private static Tag sign(Sight sight, Entity entity, TextDisplayEntityRenderState state) {
        Display.RenderState how = state.renderState;
        Display.TextDisplay.TextRenderState text = state.textRenderState;
        if (how == null || text == null || state.cachedInfo == null) return null;
        if ((text.textOpacity().get(state.interpolationProgress) & 255) < FAINT) return null;
        // as DisplayRenderer turns it. It is drawn from the front only, and one of no size is not seen
        Display.BillboardConstraints turns = how.billboardConstraints();
        boolean aside = turns == Display.BillboardConstraints.VERTICAL || turns == Display.BillboardConstraints.CENTER;
        boolean upwards = turns == Display.BillboardConstraints.HORIZONTAL || turns == Display.BillboardConstraints.CENTER;
        double yaw = Math.toRadians(aside ? state.cameraYRot - 180 : state.entityYRot);
        double pitch = Math.toRadians(upwards ? -state.cameraXRot : state.entityXRot);
        Matrix4f pose = new Matrix4f().rotation(new Quaternionf().rotationYXZ((float) -yaw, (float) pitch, 0))
            .mul(how.transformation().get(state.interpolationProgress).getMatrix());
        Vec3 across = vec(pose.transformDirection(new Vector3f(1, 0, 0)));
        Vec3 up = vec(pose.transformDirection(new Vector3f(0, 1, 0)));
        double height = (state.cachedInfo.lines().size() * LINE - 1) * PIXEL;
        Vec3 at = entity.position().add(vec(pose.transformPosition(new Vector3f(0, (float) height / 2, 0))));
        if (across.cross(up).dot(sight.eye.subtract(at)) <= 0) return null;
        return shown(sight, entity, readable(text.text()), at, true, (text.flags() & SEE_THROUGH) != 0);
    }

    /** What it says, with ? for the letters that the game scrambles on the screen. */
    private static String readable(Component text) {
        StringBuilder read = new StringBuilder();
        text.visit((style, part) -> {
            read.append(style.isObfuscated() ? part.replaceAll("\\S", "?") : part);
            return Optional.empty();
        }, Style.EMPTY);
        return read.toString();
    }

    private static Vec3 vec(Vector3f from) {
        return new Vec3(from.x, from.y, from.z);
    }

    /** The tag if it is on the screen. Those that show through walls show through fog and darkness too. */
    private static Tag shown(Sight sight, Entity entity, String text, Vec3 at, boolean sign, boolean through) {
        if (text.isBlank() || !(through ? sight.onScreen(at) : sight.inView(at))) return null;
        boolean hidden = !sight.clear(at, null);
        return hidden && !through ? null : new Tag(entity, text, at, sign, hidden, at.distanceTo(sight.eye));
    }

    private static JsonObject describe(Sight sight, Tag tag) {
        JsonObject json = new JsonObject();
        boolean seen = !tag.sign && sight.sees(tag.entity);
        json.addProperty("id", tag.entity.getId());
        json.addProperty("text", tag.text.length() > LONGEST ? tag.text.substring(0, LONGEST) : tag.text);
        if (tag.entity instanceof Player && (seen || tag.text.contains(tag.entity.getName().getString()))) json.addProperty("player", tag.entity.getName().getString());
        if (tag.sign) json.addProperty("type", "text_display");
        Vec3 at = seen ? tag.at : sight.eye.add(tag.at.subtract(sight.eye).scale(judged(tag.away) / tag.away));
        json.addProperty("x", Reader.round(at.x));
        json.addProperty("y", Reader.round(at.y));
        json.addProperty("z", Reader.round(at.z));
        json.addProperty("seen", seen);
        if (tag.hidden && !seen) json.addProperty("behind", true);
        return json;
    }

    /** A distance as a person can tell it from the size of the letters: in steps of a tenth. */
    static double judged(double away) {
        return Math.exp(Math.round(Math.log(away) / STEP) * STEP);
    }
}
