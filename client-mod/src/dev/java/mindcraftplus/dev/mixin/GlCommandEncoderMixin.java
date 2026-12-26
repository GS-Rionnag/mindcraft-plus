package mindcraftplus.dev.mixin;

import com.mojang.blaze3d.buffers.GpuBuffer;
import com.mojang.blaze3d.buffers.GpuBufferSlice;
import com.mojang.blaze3d.platform.NativeImage;
import com.mojang.blaze3d.systems.RenderPassBackend;
import com.mojang.blaze3d.textures.GpuTexture;
import com.mojang.blaze3d.textures.GpuTextureView;
import java.nio.ByteBuffer;
import java.util.OptionalDouble;
import java.util.OptionalInt;
import java.util.function.Supplier;
import mindcraftplus.dev.Change;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/** Tells what is written to, so that its copy at the other driver is made again. */
@Mixin(targets = "com.mojang.blaze3d.opengl.GlCommandEncoder")
abstract class GlCommandEncoderMixin {
    @Inject(method = "createRenderPass(Ljava/util/function/Supplier;Lcom/mojang/blaze3d/textures/GpuTextureView;Ljava/util/OptionalInt;Lcom/mojang/blaze3d/textures/GpuTextureView;Ljava/util/OptionalDouble;)Lcom/mojang/blaze3d/systems/RenderPassBackend;", at = @At("HEAD"))
    private void mindcraftDev$drawnOn(Supplier<String> label, GpuTextureView color, OptionalInt clear, GpuTextureView depth, OptionalDouble far, CallbackInfoReturnable<RenderPassBackend> info) {
        Change.changed(color.texture());
    }

    @Inject(method = "clearColorTexture", at = @At("HEAD"))
    private void mindcraftDev$cleared(GpuTexture color, int to, CallbackInfo info) {
        Change.changed(color);
    }

    @Inject(method = "clearColorAndDepthTextures(Lcom/mojang/blaze3d/textures/GpuTexture;ILcom/mojang/blaze3d/textures/GpuTexture;D)V", at = @At("HEAD"))
    private void mindcraftDev$cleared(GpuTexture color, int to, GpuTexture depth, double far, CallbackInfo info) {
        Change.changed(color);
    }

    @Inject(method = "clearColorAndDepthTextures(Lcom/mojang/blaze3d/textures/GpuTexture;ILcom/mojang/blaze3d/textures/GpuTexture;DIIII)V", at = @At("HEAD"))
    private void mindcraftDev$cleared(GpuTexture color, int to, GpuTexture depth, double far, int x, int y, int width, int height, CallbackInfo info) {
        Change.changed(color);
    }

    @Inject(method = "writeToBuffer", at = @At("HEAD"))
    private void mindcraftDev$written(GpuBufferSlice to, ByteBuffer data, CallbackInfo info) {
        Change.changed(to);
    }

    @Inject(method = "mapBuffer", at = @At("HEAD"))
    private void mindcraftDev$mapped(GpuBufferSlice at, boolean read, boolean write, CallbackInfoReturnable<GpuBuffer.MappedView> info) {
        if (write) Change.changed(at);
    }

    @Inject(method = "copyToBuffer", at = @At("HEAD"))
    private void mindcraftDev$copied(GpuBufferSlice from, GpuBufferSlice to, CallbackInfo info) {
        Change.changed(to);
    }

    @Inject(method = "writeToTexture(Lcom/mojang/blaze3d/textures/GpuTexture;Lcom/mojang/blaze3d/platform/NativeImage;IIIIIIII)V", at = @At("HEAD"))
    private void mindcraftDev$written(GpuTexture to, NativeImage image, int level, int layer, int x, int y, int width, int height, int from_x, int from_y, CallbackInfo info) {
        Change.changed(to);
    }

    @Inject(method = "writeToTexture(Lcom/mojang/blaze3d/textures/GpuTexture;Ljava/nio/ByteBuffer;Lcom/mojang/blaze3d/platform/NativeImage$Format;IIIIII)V", at = @At("HEAD"))
    private void mindcraftDev$written(GpuTexture to, ByteBuffer data, NativeImage.Format format, int level, int layer, int x, int y, int width, int height, CallbackInfo info) {
        Change.changed(to);
    }

    @Inject(method = "copyTextureToBuffer(Lcom/mojang/blaze3d/textures/GpuTexture;Lcom/mojang/blaze3d/buffers/GpuBuffer;JLjava/lang/Runnable;IIIII)V", at = @At("HEAD"))
    private void mindcraftDev$copied(GpuTexture from, GpuBuffer to, long at, Runnable then, int level, int x, int y, int width, int height, CallbackInfo info) {
        Change.changed(to);
    }

    @Inject(method = "copyTextureToTexture", at = @At("HEAD"))
    private void mindcraftDev$copied(GpuTexture from, GpuTexture to, int level, int to_x, int to_y, int from_x, int from_y, int width, int height, CallbackInfo info) {
        Change.changed(to);
    }
}
