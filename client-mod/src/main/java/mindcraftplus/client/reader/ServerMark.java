package mindcraftplus.client.reader;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.HexFormat;
import java.util.Locale;

/**
 * A mark by which Node knows the address of a server again without being told it. It is made with a random key that stays in
 * a file beside the game's settings: from a plain hash one could find the address by trying many.
 */
public final class ServerMark {
    static final String FILE = "mindcraft-client.key";
    private static final int KEY_BYTES = 32;
    private static final int BLOCK_BYTES = 64; // of SHA-256

    private ServerMark() {
    }

    /** @return the mark, or an empty text when there is no address or no key. The server is an unknown one then */
    public static String of(String address, Path folder) {
        if (address == null || address.isBlank()) return "";
        try {
            return HexFormat.of().formatHex(hmac(key(folder.resolve(FILE)), plain(address).getBytes(StandardCharsets.UTF_8)), 0, 16);
        } catch (IOException e) {
            System.err.println("[mindcraft-client] Cannot use " + FILE + ", so servers are not known again: " + e.getClass().getSimpleName());
            return "";
        }
    }

    /** The same server can be written in several ways. */
    static String plain(String address) {
        return address.trim().toLowerCase(Locale.ROOT).replaceFirst(":25565$", "").replaceFirst("\\.$", "");
    }

    private static byte[] key(Path file) throws IOException {
        byte[] key = read(file);
        if (key.length == KEY_BYTES) return key;
        byte[] made = new byte[KEY_BYTES];
        new SecureRandom().nextBytes(made);
        // whole or not there at all, and on Linux and macOS for its owner alone to read
        Path whole = Files.createTempFile(file.getParent(), FILE, ".new");
        try {
            Files.write(whole, made);
            if (key.length > 0) Files.delete(file); // a damaged one
            Files.move(whole, file);
        } catch (FileAlreadyExistsException e) {
            // another game that began at the same moment made it
        } finally {
            Files.deleteIfExists(whole);
        }
        key = read(file);
        if (key.length != KEY_BYTES) throw new IOException("no key");
        return key;
    }

    private static byte[] read(Path file) throws IOException {
        try {
            return Files.readAllBytes(file);
        } catch (NoSuchFileException e) {
            return new byte[0];
        }
    }

    /** HMAC with SHA-256 (RFC 2104). By hand, since the build allows the mod no library that is not on its list. */
    static byte[] hmac(byte[] key, byte[] message) {
        byte[] inner = new byte[BLOCK_BYTES];
        byte[] outer = new byte[BLOCK_BYTES];
        for (int i = 0; i < BLOCK_BYTES; i++) {
            byte part = i < key.length ? key[i] : 0;
            inner[i] = (byte) (part ^ 0x36);
            outer[i] = (byte) (part ^ 0x5c);
        }
        return sha256(outer, sha256(inner, message));
    }

    private static byte[] sha256(byte[] first, byte[] second) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            digest.update(first);
            return digest.digest(second);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e); // every Java has it
        }
    }
}
