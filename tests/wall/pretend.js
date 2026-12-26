// Made-up tests on a page of their own, to see what the page looks like with many of them. No game is started.
//
// Usage: node tests/wall/pretend.js [how many, 12] [seconds, 300]        then open http://127.0.0.1:8601

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createCanvas } from 'canvas';

const me = fileURLToPath(import.meta.url);
const ABOUT = ['The bot finds its way around obstacles it has never seen: walls, gaps, water, stairs, doors', 'The bot digs, picks up, eats and places things',
    'The bot fights creatures, or gets away from them, and has to stay alive', 'The owner touches a key or the mouse, and the bot lets go at once', '4 versions of the bot play the same 7 practice courses, to see which is better'];
const PARTS = ['Around a wall in the middle, with room on both sides', 'Up three steps of one block each', 'A gap of two blocks over water', 'A zombie at night with bare hands'];
const PLACES = ['movement', 'mining', 'combat', 'look around', 'course scores', 'tunnel run'];

async function play(i) {
    const { about, checked, part, said, showGame, task } = await import('../client/lib/wall.js');
    const began = Date.now(), last = { at: 0, answer: null };
    let n = 1;
    about(ABOUT[i % ABOUT.length]);
    const attempt = i % 5 === 4 ? { name: `idea ${i}`, by: PLACES[i % 6], score: 60 + i, best: 74 } : null;
    const next = () => part({ n, of: 8, name: `part ${n}`, about: PARTS[(i + n) % 4], attempt });
    next();
    setInterval(() => {
        checked('it got there', (i + n) % 7 > 0, `in ${n} s`);
        said('report', 'You walked there.');
        n = n % 8 + 1;
        next();
        task('goTo', { target: { block_type: ['gold_block', 'oak_door', 'redstone_block'][n % 3] } });
    }, 7000 + 900 * i);
    const picture = (width) => {
        const canvas = createCanvas(width, Math.round(width * 9 / 16)), draw = canvas.getContext('2d');
        const t = (Date.now() - began) / 1000;
        draw.fillStyle = `hsl(${205 + 8 * (i % 5)} 60% 68%)`;
        draw.fillRect(0, 0, width, width);
        draw.fillStyle = `hsl(${90 + 12 * (i % 6)} 32% 38%)`;
        draw.fillRect(0, width * 0.3, width, width);
        for (let k = 0; k < 7; k++) {
            const size = width * (0.03 + ((k * 0.13 + t * 0.03) % 1) * 0.2);
            draw.fillStyle = `hsl(${30 * k} 25% ${32 + 5 * k}%)`;
            draw.fillRect(width * ((k * 0.37 + i * 0.1) % 1), width * 0.31 - size * 0.3, size, size);
        }
        return canvas.toBuffer('image/jpeg').toString('base64');
    };
    let count = 0;
    showGame({ last, screenshots: '.', look: (op, { width }) => Promise.resolve({ jpeg: picture(width), n: ++count }), status: () => {
        const down = ['key.forward', ...count % 3 ? ['key.sprint'] : [], ...count % 5 ? [] : ['key.jump']];
        Object.assign(last, { at: Date.now(), answer: { x: 1, y: 2, z: 3, bot: true, screen: null, down, health: 20 - i % 9, food: 18 } });
        return Promise.resolve();
    } });
}

async function main() {
    const many = Number(process.argv[2] ?? 12), seconds = Number(process.argv[3] ?? 300);
    const dir = mkdtempSync(path.join(tmpdir(), 'wall-pretend-'));
    const slots = path.join(dir, 'slots');
    mkdirSync(slots);
    // TEST_PUBLIC_DIR too: its page has the switch of the public page, which would else be the owner's real one
    const env = { ...process.env, TEST_PUBLIC_DIR: path.join(dir, 'public'), TEST_GUEST_DIR: path.join(dir, 'guests'), MINDCRAFT_TESTS_DIR: dir, CLIENT_SLOT_DIR: slots, TEST_WALL_FEEDBACK: path.join(dir, 'feedback'), TEST_WALL_FAR: '', TEST_WALL_PORT: process.env.TEST_WALL_PORT ?? '8601', TEST_WALL_BOT: 'bot:nobody' };
    const children = [spawn(process.execPath, [path.join(path.dirname(me), 'server.js')], { env, stdio: 'inherit' })];
    writeFileSync(path.join(slots, `wait-2-${String(Date.now()).padStart(15, '0')}-${process.pid}-mining`), '');
    for (let i = 0; i < many; i++) {
        children.push(spawn(process.execPath, [me, '--play', String(i)], { env: { ...env, TEST_RUN_BY: 'none', TEST_RUN_FOR: PLACES[i % 6], TEST_RUN_WHY: 'As fast as it can be while it moves like a person' }, stdio: 'inherit' }));
        await new Promise(resolve => { setTimeout(resolve, 300); });
    }
    const end = () => {
        children.forEach(child => child.kill());
        setTimeout(() => {
            rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
            process.exit();
        }, 500);
    };
    process.on('SIGINT', end);
    setTimeout(end, seconds * 1000);
}

(process.argv[2] === '--play' ? play(Number(process.argv[3])) : main()).catch(error => {
    console.error(error);
    process.exit(1);
});
