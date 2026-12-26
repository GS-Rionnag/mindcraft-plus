package mindcraftplus.dev.mixin;

import com.mojang.blaze3d.vertex.VertexSorting;
import mindcraftplus.dev.Drawing;
import net.minecraft.client.renderer.SectionBufferBuilderPack;
import net.minecraft.client.renderer.chunk.RenderSectionRegion;
import net.minecraft.client.renderer.chunk.SectionCompiler;
import net.minecraft.client.renderer.chunk.VisGraph;
import net.minecraft.core.BlockPos;
import net.minecraft.core.SectionPos;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/** While nobody looks, a part of the world gets no shapes. Only from where to where one can see through it is worked out, as the game does it. */
@Mixin(SectionCompiler.class)
abstract class SectionCompilerMixin {
    @Inject(method = "compile", at = @At("HEAD"), cancellable = true)
    private void mindcraftDev$onlySeenThrough(SectionPos section, RenderSectionRegion region, VertexSorting sorting, SectionBufferBuilderPack buffers,
            CallbackInfoReturnable<SectionCompiler.Results> info) {
        if (Drawing.active()) return;
        Drawing.withoutShape(section);
        VisGraph graph = new VisGraph();
        BlockPos from = section.origin();
        for (BlockPos pos : BlockPos.betweenClosed(from, from.offset(15, 15, 15))) if (region.getBlockState(pos).isSolidRender()) graph.setOpaque(pos);
        SectionCompiler.Results results = new SectionCompiler.Results();
        results.visibilitySet = graph.resolve();
        info.setReturnValue(results);
    }
}
