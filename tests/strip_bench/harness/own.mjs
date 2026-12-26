// The same with the repository's own SimBody, untouched: one or more steps of one block with a trench one wide behind them, broken here and there.
import { rng } from './sim.mjs';
const [version, kind, from, to, verbose] = process.argv.slice(2);
const { SimBody, SimWorld } = await import(`../${version}/tests/unit/helpers/sim_body.js`);
const { travel } = await import(`../${version}/src/body/skills/travel.js`);
let think = 0; performance.now = () => think += 0.2;
const pick = (R, l) => l[Math.floor(R() * l.length)];
let falls = 0, n = 0, got = 0; const list = [];
for (let seed = Number(from); seed < Number(to); seed++) {
    const R = rng(seed * 101 + 7);
    const every = pick(R, [4, 5, 7, 9]), whole = pick(R, [0.5, 0.7, 1]), deep = 12, slant = kind === 'along' ? pick(R, [2, 3, 4]) : 0;
    const level = (x, z) => 110 - Math.max(0, Math.floor((z - 4 + (slant ? Math.floor((x + 200) / slant) - Math.floor(200 / slant) : 0)) / every + 1));
    const seg = new Map(), open = (x, z) => { const k = `${Math.floor(x / 3)},${level(x, z)}`; if (!seg.has(k)) seg.set(k, rng(seed * 977 + Math.floor(x / 3) * 31 + level(x, z) * 7)() < whole); return seg.get(k); };
    const hole = (x, z) => z > 1 && level(x, z - 1) === level(x, z) + 1 && open(x, z);
    const world = new SimWorld((x, z) => hole(x, z) ? level(x, z) - deep : level(x, z));
    // foot: something lies at the foot of a step. follow: somebody to go after, who stops or turns now and then. along: a goal far to the side
    const spots = []; for (let x = -9; x <= 9; x++) for (let z = 4; z < 30; z++) if (level(x, z - 1) === level(x, z) + 1 && !hole(x, z)) spots.push([x, z]);
    const goals = kind === 'foot' ? Array.from({ length: 3 }, () => pick(R, spots.length ? spots : [[0, 20]])).sort((a, b) => a[1] - b[1]) : [[Math.round((R() - 0.5) * 60), 34]];
    if (kind === 'along') goals[0] = [(R() < 0.5 ? 1 : -1) * 34, 12];
    while (hole(...goals.at(-1))) goals.at(-1)[1]++;
    const body = new SimBody(world, { x: 0.2 + R() * 0.6, y: level(0, 0) + 1, z: 0.2 + R() * 0.6, yaw: R() * 60 - 30, pitch: 10 });
    let left = 900, fell = null;
    body.on_tick = () => { const s = body.state; if (!fell && s && s.y < level(Math.floor(s.x), Math.floor(s.z)) - 1.5) fell = { ...s, t: body.trace.length }; };
    const ctx = { body, check() {}, nextState: () => left-- > 0 && !fell ? body.nextState() : Promise.reject(new Error('enough')) };
    await body.takeControl();
    try { for (const [x, z] of goals) { const { reason } = await travel(ctx, () => ({ x: x + 0.5, y: level(x, z) + 1, z: z + 0.5, radius: 1 })); if (!reason) got++; } } catch (e) { if (e.message !== 'enough') throw e; }
    body.stop(); n++;
    if (fell) { falls++; list.push(seed);
        if (verbose) { console.log(`seed ${seed} every ${every} whole ${whole} goals ${JSON.stringify(goals)} fell at ${fell.x.toFixed(2)} ${fell.y.toFixed(2)} ${fell.z.toFixed(2)}`);
            for (const s of body.trace.slice(fell.t - 22, fell.t - 4)) console.log(`   ${s.x.toFixed(2)} ${s.y.toFixed(2)} ${s.z.toFixed(2)} ${s.on_ground ? 'G' : ' '} yaw ${s.yaw.toFixed(0)} pitch ${s.pitch.toFixed(0)} [${s.keys}]`); } }
}
console.log(version, kind, `fell in ${falls} of ${n}, goals reached ${got}`, list.slice(0, 20).join(' '));
