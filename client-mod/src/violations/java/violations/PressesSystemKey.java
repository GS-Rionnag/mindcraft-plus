package violations;

import java.awt.AWTException;
import java.awt.Robot;

class PressesSystemKey {
    void act() throws AWTException {
        new Robot().keyPress(87);
    }
}
