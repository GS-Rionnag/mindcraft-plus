// Checks in the real client that the owner's input ends a tape at once: a key, a click, the wheel and the mouse.
//
// node C:/Users/giris/.orca/bots/mindcraft/skills/client-slot/client-slot.mjs -- node lab/movement/client/stop.js

import process from 'node:process';
import { check, count, sleep, until } from '../../../tests/client/lib/checks.js';
import { KEY, driver, focus, press, release, status } from '../../../tests/client/lib/game.js';
import { build } from '../courses.js';
import { KEYS } from '../physics.js';
import { Client, step } from './real.js';
import { HUMAN } from '../../../src/body/human.js';

const OWNER = {
    'a key': () => press(KEY.TAB),
    'a click': () => driver('button', { button: 2, action: 1 }),
    'the wheel': () => driver('scroll'),
    'the mouse': async () => { for (let i = 0; i < 3; i++) await driver('move', { x: 300 + 40 * i, y: 200 }); },
};

async function main() {
    const client = new Client();
    try {
        await client.open();
        await client.build(build('low'));
        for (const [what, touch] of Object.entries(OWNER)) {
            await focus();
            await client.link.ask('take', { driver: 'movement lab', human: HUMAN });
            await client.toStart();
            const run = KEYS.forward | KEYS.sprint;
            await client.link.ask('play', { steps: Array.from({ length: 200 }, (_, t) => step(t % 3 < 2 ? run | KEYS.jump : run, 1)) });
            await until('the bot to run', async () => (await status()).down.includes('key.forward'));
            await sleep(600);
            await touch();
            const now = await status(); // the next thing the game does after the touch
            check(`${what} takes the controls back`, now.bot === false);
            const of_bot = now.down.filter(name => /forward|jump|sprint/.test(name));
            check(`${what} lets go of every key`, of_bot.length === 0, of_bot.join(' '));
            await sleep(500);
            const [a] = [await status()];
            await sleep(300);
            const b = await status();
            check(`after ${what} nothing goes on`, Math.hypot(a.x - b.x, a.z - b.z) < 0.001 && a.yaw === b.yaw && !b.bot);
            await client.link.ask('play', { steps: [step(run)] }).then(() => check(`after ${what} steps are refused`, false), () => check(`after ${what} steps are refused`, true));
            await release(KEY.TAB);
            await driver('button', { button: 2, action: 0 });
        }
    } finally {
        await client.close();
    }
    return count.failures;
}

main().then(failures => process.exit(failures ? 1 : 0), error => { console.error(error); process.exit(1); });
