package mindcraftplus.dev;

import com.mojang.blaze3d.opengl.GlStateManager;
import com.mojang.blaze3d.opengl.GlTexture;
import com.mojang.blaze3d.pipeline.RenderTarget;
import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.textures.GpuTexture;
import com.mojang.blaze3d.textures.TextureFormat;
import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL30;

/** The picture in another size, made by the driver. A film and a video of one game want different ones. */
final class Shrink {
    private final GpuTexture small;
    private final int width;
    private final int height;
    private final int from = GlStateManager.glGenFramebuffers();
    private final int to = GlStateManager.glGenFramebuffers();

    Shrink(int width, int height) {
        this.width = width;
        this.height = height;
        small = RenderSystem.getDevice().createTexture("Shrink", GpuTexture.USAGE_COPY_SRC | GpuTexture.USAGE_RENDER_ATTACHMENT, TextureFormat.RGBA8, width, height, 1, 1);
    }

    GpuTexture of(RenderTarget target) {
        if (target.width == width && target.height == height) return target.getColorTexture();
        attach(GL30.GL_READ_FRAMEBUFFER, from, target.getColorTexture());
        attach(GL30.GL_DRAW_FRAMEBUFFER, to, small);
        GlStateManager._disableScissorTest(); // it would cut the picture
        GL30.glBlitFramebuffer(0, 0, target.width, target.height, 0, 0, width, height, GL11.GL_COLOR_BUFFER_BIT, GL11.GL_LINEAR);
        GlStateManager._glBindFramebuffer(GL30.GL_READ_FRAMEBUFFER, 0);
        GlStateManager._glBindFramebuffer(GL30.GL_DRAW_FRAMEBUFFER, 0);
        return small;
    }

    private static void attach(int where, int fbo, GpuTexture texture) {
        GlStateManager._glBindFramebuffer(where, fbo);
        GlStateManager._glFramebufferTexture2D(where, GL30.GL_COLOR_ATTACHMENT0, GL11.GL_TEXTURE_2D, ((GlTexture) texture).glId(), 0);
    }

    void close() {
        small.close();
        GlStateManager._glDeleteFramebuffers(from);
        GlStateManager._glDeleteFramebuffers(to);
    }
}
