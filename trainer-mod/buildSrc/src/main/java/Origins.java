import java.util.List;
import java.util.Map;
import java.util.Set;
import org.objectweb.asm.Handle;
import org.objectweb.asm.Opcodes;
import org.objectweb.asm.Type;
import org.objectweb.asm.tree.AbstractInsnNode;
import org.objectweb.asm.tree.ClassNode;
import org.objectweb.asm.tree.FieldInsnNode;
import org.objectweb.asm.tree.InvokeDynamicInsnNode;
import org.objectweb.asm.tree.MethodInsnNode;
import org.objectweb.asm.tree.MethodNode;
import org.objectweb.asm.tree.analysis.Analyzer;
import org.objectweb.asm.tree.analysis.AnalyzerException;
import org.objectweb.asm.tree.analysis.Frame;
import org.objectweb.asm.tree.analysis.SourceInterpreter;
import org.objectweb.asm.tree.analysis.SourceValue;

/**
 * Where a list, a map or an array came from before it is changed. Changing it is allowed only when it was made in this method, or lies in a field of the mod
 * that is only ever given such a one. What a method was given, or got from another method, counts as the game's.
 */
final class Origins {
    private static final Set<String> CHANGES = Set.of("add", "addAll", "addFirst", "addLast", "addElement", "insertElementAt", "offer", "offerFirst", "offerLast", "push", "pop", "poll", "pollFirst", "pollLast",
        "pollFirstEntry", "pollLastEntry", "take", "takeFirst", "takeLast", "putFirst", "putLast", "transfer", "drainTo", "put", "putAll", "putIfAbsent", "set", "setAll", "setElementAt", "setSize", "setValue", "clear", "remove", "removeAll",
        "removeIf", "removeFirst", "removeLast", "removeElement", "removeElementAt", "removeAllElements", "removeRange", "retainAll", "replace", "replaceAll", "compute", "computeIfAbsent", "computeIfPresent", "merge",
        "sort", "parallelSort", "parallelSetAll", "parallelPrefix", "fill", "shuffle", "reverse", "swap", "rotate", "flip");
    private static final Set<String> COPIES = Set.of("java/util/Arrays.copyOf", "java/util/Arrays.copyOfRange", "java/lang/String.toCharArray", "java/lang/String.getBytes");

    private Origins() { }

    static void check(ClassNode node, Map<String, ClassNode> own, Set<String> problems) {
        for (MethodNode method : node.methods) {
            if (method.instructions.size() == 0) continue;
            Frame<SourceValue>[] frames;
            try {
                frames = new Analyzer<>(new Through()).analyze(node.name, method);
            } catch (AnalyzerException unclear) {
                problems.add("cannot be followed: " + method.name);
                continue;
            }
            for (int i = 0; i < frames.length; i++) {
                if (frames[i] == null) continue; // never reached
                AbstractInsnNode code = method.instructions.get(i);
                int opcode = code.getOpcode();
                if (opcode >= Opcodes.IASTORE && opcode <= Opcodes.SASTORE) {
                    if (!made(top(frames[i], 2), own)) problems.add("writes into an array that it did not make: " + method.name);
                } else if ((opcode == Opcodes.PUTFIELD || opcode == Opcodes.PUTSTATIC) && holds(((FieldInsnNode) code).desc)) {
                    if (!made(top(frames[i], 0), own)) problems.add("keeps a list or array that it did not make: " + ((FieldInsnNode) code).name);
                } else if (code instanceof MethodInsnNode call && call.owner.startsWith("java/util/") && CHANGES.contains(call.name)) {
                    int values = Type.getArgumentTypes(call.desc).length;
                    // the static ones, as Collections.sort, change what they are given first. All values count as one here
                    SourceValue changed = top(frames[i], opcode == Opcodes.INVOKESTATIC ? values - 1 : values);
                    if (!made(changed, own)) problems.add("changes what it did not make, by " + call.owner + "." + call.name + ": " + method.name);
                } else if (code instanceof InvokeDynamicInsnNode dynamic) {
                    for (Object argument : dynamic.bsmArgs) {
                        if (argument instanceof Handle handle && handle.getOwner().startsWith("java/util/") && CHANGES.contains(handle.getName())) problems.add("hands on " + handle.getOwner() + "." + handle.getName() + ": " + method.name);
                    }
                }
            }
        }
    }

    private static SourceValue top(Frame<SourceValue> frame, int below) {
        return frame.getStack(frame.getStackSize() - 1 - below);
    }

    private static boolean holds(String desc) {
        return desc.startsWith("[") || desc.startsWith("Ljava/util/") && !desc.startsWith("Ljava/util/regex/");
    }

    private static boolean made(SourceValue value, Map<String, ClassNode> own) {
        return !value.insns.isEmpty() && value.insns.stream().allMatch(from -> switch (from.getOpcode()) {
            case Opcodes.NEW, Opcodes.NEWARRAY, Opcodes.ANEWARRAY, Opcodes.MULTIANEWARRAY, Opcodes.ACONST_NULL -> true;
            case Opcodes.GETFIELD, Opcodes.GETSTATIC -> own.containsKey(((FieldInsnNode) from).owner) && holds(((FieldInsnNode) from).desc);
            case Opcodes.INVOKESTATIC, Opcodes.INVOKEVIRTUAL -> COPIES.contains(((MethodInsnNode) from).owner + "." + ((MethodInsnNode) from).name);
            default -> false;
        });
    }

    /** Follows a value through variables, copies on the stack and casts to the instruction it began with. */
    private static final class Through extends SourceInterpreter {
        Through() {
            super(Opcodes.ASM9);
        }

        @Override
        public SourceValue copyOperation(AbstractInsnNode code, SourceValue value) {
            return new SourceValue(value.getSize(), value.insns);
        }

        @Override
        public SourceValue unaryOperation(AbstractInsnNode code, SourceValue value) {
            return code.getOpcode() == Opcodes.CHECKCAST ? value : super.unaryOperation(code, value);
        }
    }
}
