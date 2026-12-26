package mindcraftplus.client.reader;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.stream.Stream;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class ServerMarkTest {
    @TempDir
    Path folder;
    @TempDir
    Path other;

    @Test
    void oneServerHasOneMarkAndAnotherComputerGivesItAnother() throws IOException {
        String mark = ServerMark.of("play.example.net", folder);
        assertEquals(32, mark.length());
        for (String same : new String[] {"play.example.net", " Play.Example.NET ", "play.example.net:25565", "play.example.net."}) {
            assertEquals(mark, ServerMark.of(same, folder), same);
        }
        assertNotEquals(mark, ServerMark.of("play.example.net:25566", folder));
        assertNotEquals(mark, ServerMark.of("play.example.net", other));
        try (Stream<Path> files = Files.list(folder)) {
            assertEquals(1, files.count());
        }
    }

    @Test
    void withoutAnAddressOrAKeyThereIsNoMark() {
        assertEquals("", ServerMark.of(null, folder));
        assertEquals("", ServerMark.of(" ", folder));
        assertEquals("", ServerMark.of("play.example.net", folder.resolve("missing")));
    }

    @Test
    void aDamagedKeyIsMadeAnew() throws IOException {
        Files.write(folder.resolve(ServerMark.FILE), new byte[7]);
        String mark = ServerMark.of("play.example.net", folder);
        assertEquals(32, mark.length());
        assertEquals(mark, ServerMark.of("play.example.net", folder));
    }

    @Test
    void theHmacIsThatOfJava() throws Exception {
        byte[] key = "0123456789abcdef0123456789abcdef".getBytes();
        byte[] message = "play.example.net".getBytes();
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key, "HmacSHA256"));
        assertArrayEquals(mac.doFinal(message), ServerMark.hmac(key, message));
    }
}
