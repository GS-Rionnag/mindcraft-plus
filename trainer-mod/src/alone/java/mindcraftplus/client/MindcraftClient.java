package mindcraftplus.client;

/** Stands in for client-mod where the test mod asks it something, so that the trainer can be tried in a game that has no client-mod. */
public final class MindcraftClient {
    private MindcraftClient() { }

    public static boolean botHasControl() {
        return false;
    }

    public static String labelText() {
        return "";
    }

    public static Timing timing() {
        return new Timing();
    }

    private static void label() { }
}
