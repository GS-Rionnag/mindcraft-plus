// node harness/run.mjs <from> <to> <family,...> [main,new] : one line of JSON for each walk
import { FAMILIES, make } from './worlds.mjs';
import { versions, walk } from './walk.mjs';
const [from, to, names = 'all', which = 'main,new', mode = ''] = process.argv.slice(2); // mode plain: keys in time, a usual picture
// 8 degrees up or down, counted at each turn back
const dips = (list) => { let n = 0, low = list[0], high = list[0], way = 0; for (const p of list) { if (way >= 0) { high = Math.max(high, p); if (high - p >= 8) { n++; way = -1; low = p; continue; } } if (way <= 0) { low = Math.min(low, p); if (p - low >= 8) { n++; way = 1; high = p; } } } return n; };
const V = await versions('..');
const real = process.hrtime.bigint();
for (const family of names === 'all' ? Object.keys(FAMILIES) : names.split(',')) for (let seed = Number(from); seed < Number(to); seed++) {
    for (const v of which.split(',')) {
        const began = process.hrtime.bigint();
        const w = make(family, seed);
        if (mode === 'plain') { w.late = '0'; w.set = { range: 64 }; w.thought = 0.2; }
        let r;
        try { r = await walk(V[v], w); } catch (error) { console.log(JSON.stringify({ family, seed, v, error: String(error.stack).slice(0, 400) })); continue; }
        const { body, world, ...rest } = r;
        const pitches = body.trace.slice(30).map(t => t.pitch);
        console.log(JSON.stringify({ family, seed, v, what: w.what, late: w.late, eyes: w.set, thought: w.thought, ...rest, dips: dips(pitches), pitch: pitches.reduce((a, b) => a + b, 0) / (pitches.length || 1), ms: Number(process.hrtime.bigint() - began) / 1e6 }));
    }
}
console.error(`took ${(Number(process.hrtime.bigint() - real) / 1e9).toFixed(1)} s`);
