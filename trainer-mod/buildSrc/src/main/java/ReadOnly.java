import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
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
 * Checks that the mod only reads the game, by reading its compiled classes. It is client-mod's InputOnly without the parts that may act, and
 * stricter: everything the mod uses of the game and of any library must be on the list, by its full name, and
 *
 * - what is listed under [read] must also give something back: a method without a result is there to change something;
 * - no field outside the mod is written, listed or not;
 * - mixins may only watch: inject without the right to cancel, and read a field. They open no method and take the place of none;
 * - no network, reflection, native code or other program, and no class of the game is extended;
 * - lists, maps and arrays are changed only when they were made here: one that came out of the game is the game's own (Origins);
 * - in the finished jar there is nothing but these classes and four known files;
 * - only Disk may write files, and only Disk and Task touch files at all. Of client-mod only the question whose event it is.
 */
final class ReadOnly {
    private static final String MOD = "mindcraftplus/trainer/";
    private static final String BOT_ACTS = "mindcraftplus/client/input/InputOut.emitting";
    private static final String MIXIN = "Lorg/spongepowered/asm/mixin/";
    // of Java by what may be used, since a list of what may not is never complete
    private static final List<String> JAVA = List.of("java/lang/", "java/util/", "java/time/", "java/nio/charset/StandardCharsets.");
    private static final List<String> NOT_JAVA = List.of("java/lang/reflect/", "java/lang/invoke/", "java/lang/foreign/", "java/lang/classfile/", "java/lang/ClassLoader", "java/lang/Runtime.",
        "java/lang/Process", "java/lang/instrument/", "java/lang/module/", "java/lang/Class.", "java/lang/System.", "java/util/ServiceLoader", "java/util/jar/", "java/util/zip/", "java/util/logging/", "java/util/prefs/",
        "java/util/Formatter", "java/util/Scanner", "java/lang/Thread.sleep", "java/util/concurrent/TimeUnit.sleep", "java/util/concurrent/locks/LockSupport.park");
    private static final Set<String> JAVA_TOO = Set.of("java/lang/System.nanoTime", "java/lang/System.currentTimeMillis", "java/lang/Class.desiredAssertionStatus", "java/lang/Class.getName",
        "java/io/IOException.<init>", "java/io/IOException.getMessage", "java/io/File.toPath",
        "java/nio/file/Path.resolve", "java/nio/file/Path.toString", "java/nio/file/Path.normalize", "java/nio/file/Path.toAbsolutePath");
    private static final Map<String, Set<String>> FILES = Map.of(
        MOD + "Disk", Set.of("java/nio/file/Files.createDirectories", "java/nio/file/Files.newOutputStream", "java/nio/file/StandardOpenOption.CREATE_NEW",
            "java/io/OutputStream.write", "java/io/OutputStream.close"),
        MOD + "Task", Set.of("java/nio/file/Files.isRegularFile", "java/nio/file/Files.readString"));
    private static final Set<String> BOOTSTRAPS = Set.of("java/lang/invoke/LambdaMetafactory", "java/lang/invoke/StringConcatFactory", "java/lang/runtime/ObjectMethods", "java/lang/runtime/SwitchBootstraps");
    private static final Set<String> PARENTS = Set.of("java/lang/Object", "java/lang/Record", "java/lang/Enum");

    private static final Set<String> IN_JAR = Set.of("META-INF/MANIFEST.MF", "fabric.mod.json", "mindcraft-trainer.mixins.json", "assets/mindcraft-trainer/lang/en_us.json");

    private final Map<String, ClassNode> own = new HashMap<>();
    private final Map<String, byte[]> compiled = new HashMap<>(); // by the name in the jar
    private final Map<String, Set<String>> lists = Map.of("[read]", new HashSet<>(), "[data]", new HashSet<>(), "[draw]", new HashSet<>(), "[start]", new HashSet<>(), "[mixin]", new HashSet<>());

    ReadOnly(Path allowedList) throws IOException {
        Set<String> section = null;
        for (String line : Files.readAllLines(allowedList)) {
            line = line.replaceFirst("#.*", "").trim();
            if (line.isEmpty()) continue;
            if (lists.containsKey(line)) section = lists.get(line);
            else if (section == null) throw new IOException("A line before the first section: " + line);
            else if (line.contains("*")) throw new IOException("Every member has to be named by itself: " + line);
            else section.add(line);
        }
    }

    /** @return what each class does that it may not, by class name. Every class is in it, most with an empty list */
    Map<String, Set<String>> check(Iterable<Path> folders) throws IOException {
        for (Path folder : folders) {
            if (!Files.isDirectory(folder)) continue;
            try (Stream<Path> files = Files.walk(folder)) {
                for (Path file : files.filter(path -> path.toString().endsWith(".class")).toList()) {
                    ClassNode node = new ClassNode();
                    byte[] bytes = Files.readAllBytes(file);
                    new ClassReader(bytes).accept(node, 0);
                    compiled.put(node.name + ".class", bytes);
                    own.put(node.name, node);
                }
            }
        }
        Map<String, Set<String>> problems = new TreeMap<>();
        for (ClassNode node : own.values()) problems.put(node.name, checkClass(node));
        return problems;
    }

    /** Classes that lie anywhere in a jar, also under another name, and whatever else is not known. @param compiled - what check() read before */
    Set<String> checkJar(Path jar) throws IOException {
        Set<String> problems = new TreeSet<>();
        Set<String> seen = new HashSet<>();
        try (ZipFile zip = new ZipFile(jar.toFile())) {
            for (ZipEntry entry : zip.stream().toList()) {
                String name = entry.getName();
                if (entry.isDirectory()) continue;
                if (!seen.add(name)) problems.add("is twice in the jar: " + name);
                if (IN_JAR.contains(name)) {
                    byte[] bytes = zip.getInputStream(entry).readAllBytes();
                    if (bytes.length > 1 && (bytes[0] == (byte) 0xCA && bytes[1] == (byte) 0xFE || bytes[0] == 'P' && bytes[1] == 'K')) problems.add("is a class or a jar under another name: " + name);
                    if (name.equals("fabric.mod.json") && new String(bytes, StandardCharsets.UTF_8).contains("\"jars\"")) problems.add("brings jars of its own");
                } else if (!name.endsWith(".class") || !compiled.containsKey(name)) {
                    problems.add("is not known: " + name);
                } else if (!Arrays.equals(compiled.get(name), zip.getInputStream(entry).readAllBytes())) {
                    problems.add("is not the class that was checked: " + name);
                }
            }
        }
        return problems;
    }

    private Set<String> checkClass(ClassNode node) {
        Set<String> problems = new TreeSet<>();
        if (!PARENTS.contains(node.superName) && !own.containsKey(node.superName)) problems.add("extends " + node.superName);
        checkMixins(node, problems);
        Origins.check(node, own, problems);
        for (MethodNode method : node.methods) {
            if ((method.access & Opcodes.ACC_NATIVE) != 0) problems.add("has the native method " + method.name);
            for (AbstractInsnNode code : method.instructions) {
                switch (code) {
                    case MethodInsnNode call -> member(node, call.owner, call.name, call.desc, false, problems);
                    case FieldInsnNode field -> member(node, field.owner, field.name, field.desc, field.getOpcode() == Opcodes.PUTFIELD || field.getOpcode() == Opcodes.PUTSTATIC, problems);
                    case InvokeDynamicInsnNode dynamic -> {
                        if (!BOOTSTRAPS.contains(dynamic.bsm.getOwner())) problems.add("links by " + dynamic.bsm.getOwner());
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
            member(from, handle.getOwner(), handle.getName(), handle.getDesc(), handle.getTag() == Opcodes.H_PUTFIELD || handle.getTag() == Opcodes.H_PUTSTATIC, problems);
        } else if (constant instanceof ConstantDynamic dynamic) {
            for (int i = 0; i < dynamic.getBootstrapMethodArgumentCount(); i++) constant(from, dynamic.getBootstrapMethodArgument(i), problems);
        }
    }

    private void member(ClassNode from, String owner, String name, String desc, boolean writes, Set<String> problems) {
        if (owner.startsWith("[")) return; // clone() of an array
        String member = owner + "." + name;
        if (own.containsKey(owner)) {
            if (declares(owner, name)) return;
            for (String above : outsideSupers(owner)) member(from, above, name, desc, writes, problems); // inherited
            return;
        }
        if (owner.startsWith(MOD)) return; // the mod itself, seen from the violations
        if (member.equals(BOT_ACTS)) return;
        if (writes) {
            problems.add("writes " + member);
            return;
        }
        if (owner.startsWith("java/")) {
            boolean allowed = JAVA_TOO.contains(member) || FILES.getOrDefault(from.name, Set.of()).contains(member)
                || JAVA.stream().anyMatch(member::startsWith) && NOT_JAVA.stream().noneMatch(member::startsWith);
            if (!allowed) problems.add("uses " + member);
            return;
        }
        if (lists.get("[data]").contains(member)) return;
        if (lists.get("[draw]").contains(member) || lists.get("[start]").contains(member)) {
            if (!from.name.equals(MOD + "Trainer")) problems.add("uses " + member + ", which only Trainer may");
            return;
        }
        if (!lists.get("[read]").contains(member)) problems.add("uses " + member + ", which is not on the list");
        else if (desc.endsWith(")V")) problems.add("uses " + member + ", which gives nothing back and so does not read");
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

    private void checkMixins(ClassNode node, Set<String> problems) {
        List<String> targets = new ArrayList<>();
        for (AnnotationNode annotation : all(node.visibleAnnotations, node.invisibleAnnotations)) {
            if (!annotation.desc.equals(MIXIN + "Mixin;")) {
                foreign(annotation, problems);
                continue;
            }
            for (Object type : list(value(annotation, "value"))) targets.add(((Type) type).getInternalName());
            for (Object name : list(value(annotation, "targets"))) targets.add(name.toString().replace('.', '/'));
        }
        for (FieldNode field : node.fields) {
            for (AnnotationNode annotation : all(field.visibleAnnotations, field.invisibleAnnotations)) foreign(annotation, problems);
        }
        for (MethodNode method : node.methods) {
            boolean explained = targets.isEmpty() || method.name.startsWith("<") || (method.access & Opcodes.ACC_SYNTHETIC) != 0;
            for (AnnotationNode annotation : all(method.visibleAnnotations, method.invisibleAnnotations)) {
                boolean reads = annotation.desc.equals(MIXIN + "gen/Accessor;"), watches = annotation.desc.equals(MIXIN + "injection/Inject;");
                if (!reads && !watches) {
                    foreign(annotation, problems);
                    continue;
                }
                explained = true;
                if (reads && (!method.desc.startsWith("()") || method.desc.endsWith("V"))) problems.add("opens a field to write it: " + method.name);
                if (watches && Boolean.TRUE.equals(value(annotation, "cancellable"))) problems.add("could keep the game from doing something: " + method.name);
                List<?> names = list(value(annotation, reads ? "value" : "method"));
                if (names.isEmpty()) problems.add("mixin that does not name what it is for: " + method.name);
                known(annotation, reads ? Set.of("value") : Set.of("method", "at", "cancellable"), method.name, problems);
                for (Object at : list(value(annotation, "at"))) known((AnnotationNode) at, Set.of("value"), method.name, problems);
                for (String target : targets) for (Object name : names) {
                    String line = (reads ? "read " : "inject ") + target + "." + name;
                    if (!lists.get("[mixin]").contains(line)) problems.add("mixin not on the list: " + line);
                }
            }
            // one without an annotation takes the place of the game's method of that name
            if (!explained) problems.add("mixin method that is neither an injection nor reads a field: " + method.name);
        }
    }

    /** Other words, such as target = @Desc, could choose another method than the one that is named. */
    private static void known(AnnotationNode annotation, Set<String> words, String method, Set<String> problems) {
        for (int i = 0; annotation.values != null && i < annotation.values.size(); i += 2) {
            if (!words.contains(annotation.values.get(i))) problems.add("mixin with the word " + annotation.values.get(i) + ": " + method);
        }
    }

    private static void foreign(AnnotationNode annotation, Set<String> problems) {
        if (annotation.desc.startsWith("Lcom/llamalad7/") || annotation.desc.startsWith("Lorg/spongepowered/")) problems.add("uses the mixin annotation " + annotation.desc);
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
