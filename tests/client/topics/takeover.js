import { check, section, sleep, until } from '../lib/checks.js';
import { KEY, driver, press, release, status } from '../lib/game.js';
import { connectApp } from '../lib/outside.js';
import { COURSES, build } from './travel.js';

export const about = 'The owner takes over in the middle of a jump, a climb, a swim or a door';
export const tool = true;

// The owner takes over in the middle of a move that needs care: in the air, on a ladder, in the water and at a door.

export const order = 61;

const MOMENTS = [
    { course: 'gaps', when: 'over a gap', at: (now, { start }, along) => along > 5.6 && along < 7.5 && now.y > start + 0.1,
        how: 'a key', input: () => press(KEY.W), after: () => release(KEY.W), own: 'key.forward' },
    { course: 'ladder', when: 'on a ladder', at: (now, { start }) => now.y > start + 1.8 && now.y < start + 4,
        how: 'the mouse', input: async () => { await driver('move', { x: 500, y: 300 }); await driver('move', { x: 503, y: 300 }); }, own: '' },
    { course: 'water', when: 'in the water', at: (now, _, along) => along > 7 && along < 12,
        how: 'the wheel', input: () => driver('scroll'), own: '' },
    { course: 'door', when: 'at a door', at: (now, _, along) => along > 4.5,
        how: 'a click', input: () => driver('button', { button: 2, action: 1 }), after: () => driver('button', { button: 2, action: 0 }), own: 'key.pickItem,key.spectatorHotbar' },
];

export async function run() {
    section('the owner takes over in the middle of a move');
    const app = await connectApp();
    for (const { course, when, at, how, input, after, own } of MOMENTS) {
        const built = await build(COURSES[course]);
        const answer = app.call('goTo', { target: { block_loc: built.to }, closeness: 1 });
        await until(`the player to be ${when}`, async () => { const now = await status(); return now.bot && at(now, built, now.z - built.origin[1]); }, 25);
        await input();
        const now = await status();
        const held = now.down.join();
        check(`${how} stops it ${when} and lets go of every key`, !now.bot && (held === own || held === ''), `held: ${held || 'nothing'}`);
        await after?.();
        await sleep(600);
        const later = await status();
        check('and it stays stopped', !later.bot && later.down.length === 0, later.down.join());
        await answer;
        await app.call('resume', { restart_task: false });
    }
}
