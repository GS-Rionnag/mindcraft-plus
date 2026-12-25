import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import org.gradle.api.DefaultTask;
import org.gradle.api.GradleException;
import org.gradle.api.file.ConfigurableFileCollection;
import org.gradle.api.file.RegularFileProperty;
import org.gradle.api.tasks.InputFile;
import org.gradle.api.tasks.InputFiles;
import org.gradle.api.tasks.OutputFile;
import org.gradle.api.tasks.PathSensitive;
import org.gradle.api.tasks.PathSensitivity;
import org.gradle.api.tasks.TaskAction;

/** Fails when the mod does something InputOnly does not allow. */
public abstract class InputOnlyCheck extends DefaultTask {
    @InputFiles
    @PathSensitive(PathSensitivity.RELATIVE)
    public abstract ConfigurableFileCollection getClasses();

    @InputFile
    @PathSensitive(PathSensitivity.NONE)
    public abstract RegularFileProperty getAllowedList();

    @OutputFile
    public abstract RegularFileProperty getReport();

    @TaskAction
    public void run() throws IOException {
        Map<String, Set<String>> found = new TreeMap<>(new InputOnly(getAllowedList().get().getAsFile().toPath())
            .check(getClasses().getFiles().stream().map(File::toPath).toList()));
        // checking nothing must not look like a pass
        if (found.isEmpty()) throw new GradleException("There were no classes to check.");
        List<String> lines = new ArrayList<>();
        found.forEach((name, problems) -> problems.forEach(problem -> lines.add(name + " " + problem)));
        Files.write(getReport().get().getAsFile().toPath(), lines);
        judge(found, lines);
    }

    protected void judge(Map<String, Set<String>> found, List<String> lines) {
        if (lines.isEmpty()) {
            getLogger().lifecycle("Input-only check: {} classes, nothing acts except through input.", found.size());
            return;
        }
        throw new GradleException("The mod may act on the game only through keyboard and mouse input:\n  " + String.join("\n  ", lines)
            + "\nIf a new line only reads the game, add it to input-only-allowed.txt.");
    }
}
