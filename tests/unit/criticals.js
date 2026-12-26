// Compares simulated fights with and without critical hits, on the same seeds. Usage: node tests/unit/criticals.js [fights] [enemy ...]
import { mock } from 'node:test';
import process from 'node:process';
import { HABITS } from '../../src/body/skills/fight.js';
import { among, at, attack } from './helpers/among.js';

const [count = 40, ...only] = process.argv.slice(2);
const fights = Number(count);
const seeded = (seed) => () => (seed = seed * 16807 % 2147483647) / 2147483647;
const ENEMIES = { zombie: 1, skeleton: 1, spider: 1, creeper: 1, zombies: 2 };
const WITH = { sword: [{ slot: 0, name: 'iron_sword', count: 1 }], axe: [{ slot: 0, name: 'iron_axe', count: 1 }], fists: [] };
const error = console.error;
console.error = () => {};

async function compare() {
    for (const [enemy, num] of Object.entries(ENEMIES)) for (const [weapon, items] of Object.entries(WITH)) {
        if (only.length && !only.includes(enemy)) continue;
        const kind = enemy.replace(/s$/, '');
        for (const criticals of [false, true]) {
            Object.assign(HABITS, JSON.parse(process.env.HABITS ?? '{}'), { criticals });
            const sum = { ticks: 0, blows: 0, critical: 0, lost: 0, died: 0, stopped: 0 };
            for (let i = 1; i <= fights; i++) {
                const random = seeded(i * 7919);
                random();
                mock.timers.enable({ apis: ['Date'], now: 1.7e12 });
                mock.method(Math, 'random', seeded(i * 104729));
                const mobs = Array.from({ length: num }, () => at(kind, random() * 10 - 5, 8 + random() * 3));
                let died = false, body;
                const { failed, log } = await among(mobs, attack(kind, num, { min_health: 0 }), { items, known: true, seed: i, on_tick: sim => { body = sim; }, states: 3600 }).catch(() => { died = true; return { failed: true }; });
                sum.ticks += body.ticks;
                sum.blows += body.strikes;
                sum.critical += body.criticals ?? 0;
                sum.lost += 20 - Math.max(0, body.health);
                if (died) sum.died++;
                else if (failed) sum.stopped++;
                if (failed && process.env.WHY) console.log(log);
                mock.timers.reset();
                mock.restoreAll();
            }
            const mean = (value, digits = 1) => (value / fights).toFixed(digits);
            console.log(`${enemy.padEnd(9)} ${weapon.padEnd(6)} ${criticals ? 'with   ' : 'without'} ${mean(sum.ticks / 20)} s, ${mean(sum.blows)} blows of which ${mean(sum.critical)} critical, ${mean(sum.lost)} health lost, ${sum.died} died, ${sum.stopped} not won`);
        }
    }
}

compare().catch(problem => {
    error(problem);
    process.exit(1);
});
