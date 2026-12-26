// reruns the walks with a fall, for what sort each is
import { readFileSync, writeFileSync } from 'node:fs';
import { make } from './worlds.mjs';
import { versions, walk } from './walk.mjs';
const [out, mode, which, ...files] = process.argv.slice(2);
const rows = files.flatMap(f => readFileSync(f, 'utf8').trim().split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l))).filter(r => (r.fall > 3.01 || r.lava) && which.split(',').includes(r.v));
const V = await versions('..');
const lines = [], same = [];
for (const r of rows) {
    if (r.sight.guessed_near === undefined) {
        const w = make(r.family, r.seed);
        if (mode === 'plain') { w.late = '0'; w.set = { range: 64 }; w.thought = 0.2; }
        const { body, world, ...rest } = await walk(V[r.v], w);
        same.push(rest.ticks === r.ticks && rest.fall === r.fall);
        Object.assign(r, rest);
    }
    if (r.sight) lines.push(JSON.stringify(r));
}
writeFileSync(out, lines.join('\n') + '\n');
console.log('the same again:', same.filter(Boolean).length, 'of', same.length);
