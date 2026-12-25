import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.stream.Stream;
import org.objectweb.asm.ClassReader;
import org.objectweb.asm.ConstantDynamic;
import org.objectweb.asm.Handle;
import org.objectweb.asm.Opcodes;
import org.objectweb.asm.Type;
import org.objectweb.asm.tree.AbstractInsnNode;
import org.objectweb.asm.tree.AnnotationNode;
import org.objectweb.asm.tree.ClassNode;
import org.objectweb.asm.tree.FieldInsnNode;
import org.objectweb.asm.tree.FieldNode;
import org.objectweb.asm.tree.InvokeDynamicInsnNode;
import org.objectweb.asm.tree.LdcInsnNode;
import org.objectweb.asm.tree.MethodInsnNode;
import org.objectweb.asm.tree.MethodNode;

/**
 * Checks that the mod acts on the game only through keyboard and mouse input, by reading its compiled classes.
 *
 * It does not look for known ways to cheat, since a list of those is never complete. It has a list of what the mod may
 * use instead: every method and field of the game, and of any library, must be on it. Code that turns the player, sends
 * a packet or attacks needs a member that is not listed, and the build fails until a person has read the new line. On
 * top of that:
 *
 * - nothing outside Java and the mod itself may have a field written, listed or not;
 * - no reflection, method handles, native code, other processes or synthetic operating system input;
 * - network code only in the link package, which talks to mindcraft on this computer;
 * - only the input package may call the game's input handlers, and only it may reach the invokers that open them;
 * - mixins may only inject, and only into the listed methods.
 */
final class InputOnly {
    private static final String MOD = "mindcraftplus/client/";
    private static final String INPUT = MOD + "input/";
    private static final String INVOKERS = MOD + "input/mixin/";
    private static final String LINK = MOD + "link/";
    private static final String MIXIN = "Lorg/spongepowered/asm/";
    private static final Set<String> MIXIN_ANNOTATIONS = Set.of(
        MIXIN + "mixin/Mixin;", MIXIN + "mixin/injection/Inject;", MIXIN + "mixin/injection/At;", MIXIN + "mixin/gen/Invoker;");
    private static final List<String> FORBIDDEN_JAVA = List.of(
        "java/lang/reflect/", "java/lang/invoke/", "java/lang/foreign/", "java/lang/classfile/", "java/lang/ClassLoader",
        "java/lang/Runtime.", "java/lang/ProcessBuilder", "java/lang/instrument/", "java/util/ServiceLoader", "java/awt/",
        "java/beans/", "java/rmi/", "java/io/ObjectInputStream");
    private static final Set<String> FORBIDDEN_MEMBERS = Set.of(
        "java/lang/Class.forName", "java/lang/Class.newInstance", "java/lang/Class.getClassLoader",
        "java/lang/System.load", "java/lang/System.loadLibrary");

    private final Map<String, ClassNode> own = new HashMap<>();
    private final Set<String> anywhere = new HashSet<>();
    private final Set<String> inputOnly = new HashSet<>();
    private final Set<String> injected = new HashSet<>();

    InputOnly(Path allowedList) throws IOException {
        Set<String> section = null;
        for (String line : Files.readAllLines(allowedList)) {
            line = line.replaceFirst("#.*", "").trim();
            if (line.isEmpty()) continue;
            switch (line) {
                case "[anywhere]" -> section = anywhere;
                case "[input]" -> section = inputOnly;
                case "[mixin]" -> section = injected;
                default -> {
                    if (section == null) throw new IOException("A line before the first section: " + line);
                    section.add(line);
                }
            }
        }
    }

    /** @return what each class does that it may not, by class name. Every class is in it, most with an empty list */
    Map<String, Set<String>> check(Iterable<Path> folders) throws IOException {
        for (Path folder : folders) {
            if (!Files.isDirectory(folder)) continue;
            try (Stream<Path> files = Files.walk(folder)) {
                for (Path file : files.filter(path -> path.toString().endsWith(".class")).toList()) {
                    ClassNode node = new ClassNode();
                    new ClassReader(Files.readAllBytes(file)).accept(node, 0);
                    own.put(node.name, node);
                }
            }
        }
        Map<String, Set<String>> problems = new HashMap<>();
        for (ClassNode node : own.values()) problems.put(node.name, checkClass(node));
        return problems;
    }

    private Set<String> checkClass(ClassNode node) {
        Set<String> problems = new TreeSet<>();
        checkAnnotations(node, problems);
        for (MethodNode method : node.methods) {
            for (AbstractInsnNode code : method.instructions) {
                switch (code) {
                    case MethodInsnNode call -> member(node, call.owner, call.name, false, problems);
                    case FieldInsnNode field -> member(node, field.owner, field.name,
                        field.getOpcode() == Opcodes.PUTFIELD || field.getOpcode() == Opcodes.PUTSTATIC, problems);
                    case InvokeDynamicInsnNode dynamic -> {
                        for (Object argument : dynamic.bsmArgs) constant(node, argument, problems);
                    }
                    case LdcInsnNode load -> constant(node, load.cst, problems);
                    default -> { }
                }
            }
        }
        return problems;
    }

    private void constant(ClassNode from, Object constant, Set<String> problems) {
        if (constant instanceof Handle handle) {
            member(from, handle.getOwner(), handle.getName(),
                handle.getTag() == Opcodes.H_PUTFIELD || handle.getTag() == Opcodes.H_PUTSTATIC, problems);
        } else if (constant instanceof ConstantDynamic dynamic) {
            for (int i = 0; i < dynamic.getBootstrapMethodArgumentCount(); i++) constant(from, dynamic.getBootstrapMethodArgument(i), problems);
        }
    }

    private void member(ClassNode from, String owner, String name, boolean writes, Set<String> problems) {
        if (owner.startsWith("[")) return; // clone() of an array
        String member = owner + "." + name;
        if (own.containsKey(owner)) {
            if (owner.startsWith(INVOKERS) && !from.name.startsWith(INPUT)) {
                problems.add("reaches the input handlers outside the input package: " + member);
            }
            if (declares(owner, name)) return;
            // inherited, as when a mixin extends the class it changes: it is the outside class that is used
            for (String above : outsideSupers(owner)) member(from, above, name, writes, problems);
            return;
        }
        if (owner.startsWith("mindcraftplus/")) { // the mod's own, seen from the fixtures
            if (owner.startsWith(INVOKERS)) problems.add("reaches the input handlers outside the input package: " + member);
            return;
        }
        if (owner.startsWith("java/")) {
            boolean getsMembers = owner.equals("java/lang/Class") && name.matches("get(Declared)?(Method|Field|Constructor)s?");
            if (getsMembers || FORBIDDEN_MEMBERS.contains(member) || FORBIDDEN_JAVA.stream().anyMatch(member::startsWith)) {
                problems.add("uses " + member);
            }
            if ((owner.startsWith("java/net/") || owner.startsWith("java/nio/channels/")) && !from.name.startsWith(LINK)) {
                problems.add("uses the network outside the link package: " + member);
            }
            return;
        }
        if (writes) {
            problems.add("writes " + member);
        } else if (inputOnly.contains(member)) {
            if (!from.name.startsWith(INPUT)) problems.add("acts outside the input package: " + member);
        } else if (!anywhere.contains(member) && !anywhere.contains(owner + ".*")) {
            problems.add("uses " + member + ", which is not on the list");
        }
    }

    private boolean declares(String owner, String name) {
        ClassNode node = own.get(owner);
        if (node == null) return false;
        for (MethodNode method : node.methods) if (method.name.equals(name)) return true;
        for (FieldNode field : node.fields) if (field.name.equals(name)) return true;
        return supers(node).stream().anyMatch(above -> declares(above, name));
    }

    private List<String> outsideSupers(String owner) {
        List<String> outside = new ArrayList<>();
        for (String above : supers(own.get(owner))) {
            if (own.containsKey(above)) outside.addAll(outsideSupers(above));
            else outside.add(above);
        }
        return outside;
    }

    private static List<String> supers(ClassNode node) {
        List<String> supers = new ArrayList<>(node.interfaces);
        if (node.superName != null) supers.add(node.superName);
        return supers;
    }

    // ---- mixins ----

    private void checkAnnotations(ClassNode node, Set<String> problems) {
        List<String> targets = new ArrayList<>();
        for (AnnotationNode annotation : all(node.visibleAnnotations, node.invisibleAnnotations)) {
            mixinAnnotation(node, annotation, problems);
            if (!annotation.desc.equals(MIXIN + "mixin/Mixin;")) continue;
            for (Object type : list(value(annotation, "value"))) targets.add(((Type) type).getInternalName());
            for (Object name : list(value(annotation, "targets"))) targets.add(name.toString().replace('.', '/'));
        }
        for (FieldNode field : node.fields) {
            for (AnnotationNode annotation : all(field.visibleAnnotations, field.invisibleAnnotations)) mixinAnnotation(node, annotation, problems);
        }
        for (MethodNode method : node.methods) {
            boolean explained = targets.isEmpty() || method.name.startsWith("<");
            for (AnnotationNode annotation : all(method.visibleAnnotations, method.invisibleAnnotations)) {
                mixinAnnotation(node, annotation, problems);
                boolean invokes = annotation.desc.equals(MIXIN + "mixin/gen/Invoker;");
                if (!invokes && !annotation.desc.equals(MIXIN + "mixin/injection/Inject;")) continue;
                explained = true;
                for (String target : targets) {
                    for (Object name : list(value(annotation, invokes ? "value" : "method"))) {
                        String line = (invokes ? "invoke " : "inject ") + target + "." + name;
                        if (!injected.contains(line)) problems.add("mixin not on the list: " + line);
                    }
                }
            }
            // a mixin method without an annotation takes the place of the game's method of that name
            boolean lambda = (method.access & Opcodes.ACC_SYNTHETIC) != 0;
            if (!explained && !lambda) problems.add("mixin method that is neither an injection nor an invoker: " + method.name);
        }
    }

    private static void mixinAnnotation(ClassNode node, AnnotationNode annotation, Set<String> problems) {
        if (annotation.desc.startsWith("Lcom/llamalad7/") || annotation.desc.startsWith(MIXIN) && !MIXIN_ANNOTATIONS.contains(annotation.desc)) {
            problems.add("uses the mixin annotation " + annotation.desc);
        }
        if (annotation.desc.equals(MIXIN + "mixin/gen/Invoker;") && !node.name.startsWith(INVOKERS)) {
            problems.add("opens a method of the game outside the input package");
        }
    }

    @SafeVarargs
    private static List<AnnotationNode> all(List<AnnotationNode>... lists) {
        List<AnnotationNode> all = new ArrayList<>();
        for (List<AnnotationNode> list : lists) if (list != null) all.addAll(list);
        return all;
    }

    private static Object value(AnnotationNode annotation, String name) {
        if (annotation.values == null) return null;
        for (int i = 0; i < annotation.values.size(); i += 2) if (annotation.values.get(i).equals(name)) return annotation.values.get(i + 1);
        return null;
    }

    private static List<?> list(Object value) {
        return value == null ? List.of() : value instanceof List<?> list ? list : List.of(value);
    }
}
