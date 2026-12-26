import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.gradle.api.DefaultTask;
import org.gradle.api.GradleException;
import org.gradle.api.file.ConfigurableFileCollection;
import org.gradle.api.file.RegularFileProperty;
import org.gradle.api.provider.Property;
import org.gradle.api.tasks.Input;
import org.gradle.api.tasks.InputFile;
import org.gradle.api.tasks.InputFiles;
import org.gradle.api.tasks.Optional;
import org.gradle.api.tasks.OutputFile;
import org.gradle.api.tasks.PathSensitive;
import org.gradle.api.tasks.PathSensitivity;
import org.gradle.api.tasks.TaskAction;

/** Fails when the mod does something ReadOnly does not allow. With allMustFail it fails when one of the classes does nothing wrong, to try the check itself. */
public abstract class ReadOnlyCheck extends DefaultTask {
    @InputFiles
    @PathSensitive(PathSensitivity.RELATIVE)
    public abstract ConfigurableFileCollection getClasses();

    @InputFile
    @PathSensitive(PathSensitivity.NONE)
    public abstract RegularFileProperty getAllowedList();

    @OutputFile
    public abstract RegularFileProperty getReport();

    @Input
    @Optional
    public abstract Property<Boolean> getAllMustFail();

    @TaskAction
    public void run() throws IOException {
        Map<String, Set<String>> found = new ReadOnly(getAllowedList().get().getAsFile().toPath()).check(getClasses().getFiles().stream().map(File::toPath).toList());
        if (found.isEmpty()) throw new GradleException("There were no classes to check."); // which must not look like a pass
        List<String> lines = new ArrayList<>();
        found.forEach((name, problems) -> problems.forEach(problem -> lines.add(name + " " + problem)));
        Files.write(getReport().get().getAsFile().toPath(), lines);
        if (getAllMustFail().getOrElse(false)) {
            List<String> missed = found.entrySet().stream().filter(entry -> entry.getValue().isEmpty()).map(Map.Entry::getKey).toList();
            if (!missed.isEmpty()) throw new GradleException("The read-only check did not catch: " + missed);
            getLogger().lifecycle("Read-only check: caught all {} deliberate violations.", found.size());
        } else {
            if (!lines.isEmpty()) throw new GradleException("The mod may only read the game:\n  " + String.join("\n  ", lines)
                + "\nIf a new line only reads, add it to read-only-allowed.txt.");
            getLogger().lifecycle("Read-only check: {} classes, nothing acts, sends or writes anywhere but in the recording.", found.size());
        }
    }
}
