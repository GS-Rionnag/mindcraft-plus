package mindcraftplus.trainer;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

/** What the person is asked to do. A world has one when this file lies in its folder, and only there can anything be recorded. */
record Task(String id, String title, String text) {
    static final String FILE = "trainer-task.json";
    private static final int LONGEST = 1200; // characters, which still fit on the screen

    /** @return null if the world has none */
    static Task of(Path world) throws IOException {
        Path file = world.resolve(FILE);
        if (!Files.isRegularFile(file)) return null;
        String written;
        try {
            written = Files.readString(file);
        } catch (IOException wrong) {
            throw new IOException(Trainer.kind(wrong)); // its own words hold the path
        }
        try {
            JsonObject given = JsonParser.parseString(written).getAsJsonObject();
            Task task = new Task(given.get("id").getAsString(), given.get("title").getAsString(), given.get("text").getAsString());
            // it becomes the name of a file
            if (!task.id.matches("[a-z0-9-]{1,60}")) throw new IOException("its id may have only a-z, 0-9 and -");
            if (task.title.length() > LONGEST || task.text.length() > LONGEST) throw new IOException("its text is too long");
            return task;
        } catch (RuntimeException wrong) {
            throw new IOException("it is not a task: " + Trainer.kind(wrong));
        }
    }
}
