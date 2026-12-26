package mindcraftplus.client.motor;

/** What the owner did to the hotbar with the key, click or scroll that stops the bot. */
public enum OwnSlot {
    /** Nothing. */
    NONE,
    /** Pressed the key of another slot, which the game takes in this tick. */
    KEY,
    /** Turned the wheel, which may or may not go to another slot, and does so at once. */
    SCROLL
}
