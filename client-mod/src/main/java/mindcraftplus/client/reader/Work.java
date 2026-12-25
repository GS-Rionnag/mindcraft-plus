package mindcraftplus.client.reader;

import com.google.gson.JsonObject;

/** The answer to a question that takes longer than a tick should. */
public interface Work {
    /** Goes on for a few milliseconds. @return whether it is finished */
    boolean tick();

    JsonObject result();
}
