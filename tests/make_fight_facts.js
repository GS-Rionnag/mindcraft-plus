// Makes src/body/fight_facts.json: what a fight against one or several costs, from the simulated player of the unit tests.
//
// Usage: node tests/make_fight_facts.js [runs]                       about two minutes with the usual 40 runs, in three processes
//        node tests/make_fight_facts.js [runs] zombie stone_sword    only these, printed and not written. WHY=1 says why one did not end
//
// The player gets more health than it can lose, and never backs off. So the numbers say what the whole fight costs, and whoever reads them can
// hold them against the health there is. The ground is open, flat and seen. Skeletons are left out: with a sword or bare hands most of the
// simulated fights against them do not come to an end. Make them again when Fight in src/body/skills/fight.js changes how it fights.

import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { mock } from 'node:test';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { among, at, attack } from './unit/helpers/among.js';

const KINDS = ['zombie', 'spider'];
const PROCESSES = 3;
const WEAPONS = ['hand', 'wooden_sword', 'stone_sword', 'iron_sword', 'diamond_sword', 'stone_axe'];
const MOST = 5, PLENTY = 1000;

const share = (sorted, part) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))];
/** The middle one, and between what 8 of 10 lie. */
const spread = (all) => { const sorted = all.toSorted((a, b) => a - b); return [0.1, 0.5, 0.9].map(part => Math.round(share(sorted, part) * 10) / 10); };

async function fights(kind, weapon, runs) {
    const facts = {};
    for (let many = 1; many <= MOST; many++) {
        const seconds = [], blows = [], strikes = [];
        let unfinished = 0;
        for (let seed = 1; seed <= runs; seed++) {
            let random = seed * 7919;
            mock.timers.enable({ apis: ['Date'], now: 1.7e12 });
            mock.method(Math, 'random', () => (random = random * 16807 % 2147483647) / 2147483647);
            const mobs = Array.from({ length: many }, () => at(kind, -7 + Math.random() * 14, 4 + Math.random() * 9));
            try {
                const { body, log } = await among(mobs, attack(kind, many, { min_health: 0 }), { items: weapon === 'hand' ? [] : [{ slot: 0, name: weapon, count: 1 }], health: PLENTY, seed, known: true, states: 2400 });
                if (body.mobs.some(({ dying }) => !dying)) throw new Error(`some are left: ${log}`);
                seconds.push(body.ticks / 20);
                blows.push(body.hurt.count);
                strikes.push(body.strikes);
            } catch (error) {
                if (process.env.WHY) console.error(error.message);
                unfinished++;
            }
            mock.timers.reset();
            mock.restoreAll();
        }
        // one that mostly does not come to an end within two minutes has no numbers
        if (unfinished * 4 <= runs) facts[many] = { seconds: spread(seconds), hits: spread(blows), strikes: spread(strikes) };
        console.error(`${kind} ${weapon} ${many}: ${JSON.stringify(facts[many])} unfinished ${unfinished}`);
    }
    return facts;
}

async function main() {
    const [runs = '40', kind, weapon] = process.argv.slice(2);
    if (kind) {
        console.log(JSON.stringify(await fights(kind, weapon, Number(runs))));
    } else {
        const file = fileURLToPath(import.meta.url);
        // each in a process of its own: what the mocks keep of so many fights fills the memory of one
        const jobs = KINDS.flatMap(one => WEAPONS.map(with_it => [one, with_it])), found = new Map();
        const work = async () => {
            for (let job = jobs.shift(); job; job = jobs.shift()) {
                const [one, with_it] = job;
                found.set(`${one} ${with_it}`, await new Promise((resolve, reject) => {
                    const child = spawn(process.execPath, [file, runs, one, with_it], { stdio: ['ignore', 'pipe', 'inherit'] });
                    let text = '';
                    child.stdout.on('data', data => { text += data; });
                    child.on('close', code => { if (code) reject(new Error(`${one} ${with_it}: ${code}`)); else resolve(text.trim()); });
                }));
            }
        };
        await Promise.all(Array.from({ length: PROCESSES }, work));
        const lines = KINDS.map(one => `  "${one}": {\n${WEAPONS.map(with_it => `    "${with_it}": ${found.get(`${one} ${with_it}`)}`).join(',\n')}\n  }`);
        writeFileSync(new URL('../src/body/fight_facts.json', import.meta.url), `{\n${lines.join(',\n')}\n}\n`);
    }
}

main().catch(error => { console.error(error); process.exit(1); });
