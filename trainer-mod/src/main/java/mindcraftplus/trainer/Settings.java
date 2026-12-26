package mindcraftplus.trainer;

import com.google.gson.JsonObject;
import net.minecraft.client.Minecraft;
import net.minecraft.client.Options;

/** The options that change what a hand does or an eye sees. Compared every tick, and written when one is different. */
record Settings(double sensitivity, boolean invertX, boolean invertY, boolean smooth, boolean raw, double wheel, int fov, double fovEffects, boolean autoJump,
                boolean toggleSneak, boolean toggleSprint, boolean toggleAttack, boolean toggleUse, int sprintWindow, boolean bobbing, boolean firstPerson, boolean hudHidden,
                int renderDistance, int fps, boolean vsync, int width, int height, int pixelWidth, int pixelHeight, int guiScale, boolean fullscreen) {

    static Settings now(Minecraft minecraft) {
        Options options = minecraft.options;
        var window = minecraft.getWindow();
        return new Settings(options.sensitivity().get(), options.invertMouseX().get(), options.invertMouseY().get(), options.smoothCamera, options.rawMouseInput().get(),
            options.mouseWheelSensitivity().get(), options.fov().get(), options.fovEffectScale().get(), options.autoJump().get(),
            options.toggleCrouch().get(), options.toggleSprint().get(), options.toggleAttack().get(), options.toggleUse().get(), options.sprintWindow().get(),
            options.bobView().get(), options.getCameraType().isFirstPerson(), options.hideGui,
            options.renderDistance().get(), options.framerateLimit().get(), options.enableVsync().get(), window.getScreenWidth(), window.getScreenHeight(),
            window.getWidth(), window.getHeight(), window.getGuiScale(), window.isFullscreen());
    }

    JsonObject json() {
        JsonObject all = new JsonObject();
        all.addProperty("sensitivity", sensitivity);
        all.addProperty("invert_x", invertX);
        all.addProperty("invert_y", invertY);
        all.addProperty("smooth", smooth);
        all.addProperty("raw", raw);
        all.addProperty("wheel", wheel);
        all.addProperty("fov", fov);
        all.addProperty("fov_effects", fovEffects);
        all.addProperty("auto_jump", autoJump);
        all.addProperty("toggle_sneak", toggleSneak);
        all.addProperty("toggle_sprint", toggleSprint);
        all.addProperty("toggle_attack", toggleAttack);
        all.addProperty("toggle_use", toggleUse);
        all.addProperty("sprint_window", sprintWindow);
        all.addProperty("bobbing", bobbing);
        all.addProperty("first_person", firstPerson);
        all.addProperty("hud_hidden", hudHidden);
        all.addProperty("render_distance", renderDistance);
        all.addProperty("fps_limit", fps);
        all.addProperty("vsync", vsync);
        all.addProperty("width", width);
        all.addProperty("height", height);
        all.addProperty("pixel_width", pixelWidth);
        all.addProperty("pixel_height", pixelHeight);
        all.addProperty("gui_scale", guiScale);
        all.addProperty("fullscreen", fullscreen);
        return all;
    }
}
