package violations;

import java.io.IOException;
import java.net.Socket;

class OpensSocket {
    void act() throws IOException {
        new Socket("127.0.0.1", 25565).close();
    }
}
