import java.util.List;
import java.util.Map;
import java.util.Set;
import org.gradle.api.GradleException;

/** Runs the same check on classes that each break the rule, and fails when one of them gets through. */
public abstract class InputOnlyFixtures extends InputOnlyCheck {
    @Override
    protected void judge(Map<String, Set<String>> found, List<String> lines) {
        List<String> missed = found.entrySet().stream().filter(entry -> entry.getValue().isEmpty()).map(Map.Entry::getKey).toList();
        if (!missed.isEmpty()) throw new GradleException("The input-only check did not catch: " + missed);
        lines.forEach(line -> getLogger().info(line));
        getLogger().lifecycle("Input-only check: caught all {} deliberate violations.", found.size());
    }
}
