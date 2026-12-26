// Worlds in which something bad lies right behind a step down. Everything is in local coordinates, start at about 0, 0 looking along +z.
import { rng } from './sim.mjs';

const hash = (seed, x, z = 0, w = 0) => { let h = seed * 374761393 + x * 668265263 + z * 2147483647 + w * 1274126177 | 0; h = Math.imul(h ^ h >>> 13, 1274126177); h = Math.imul(h ^ h >>> 15, 2246822519); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
function noise(seed, scale) {
    const s = (t) => t * t * (3 - 2 * t);
    return (x, z) => {
        const fx = x / scale, fz = z / scale, ix = Math.floor(fx), iz = Math.floor(fz), ax = s(fx - ix), az = s(fz - iz);
        const v = (a, b) => hash(seed, a, b);
        return (v(ix, iz) * (1 - ax) + v(ix + 1, iz) * ax) * (1 - az) + (v(ix, iz + 1) * (1 - ax) + v(ix + 1, iz + 1) * ax) * az;
    };
}
const TOP = 150;
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** What lies in a column whose ground is at level L: text for y <= L, or undefined for plain ground. */
const BAD = {
    hole: (depth) => (y, L) => y > L - depth ? 'air' : undefined,
    lava: (depth) => (y, L) => y > L - depth ? 'lava' : undefined,
    lava_below: (depth) => (y, L) => y > L - depth ? 'air' : y > L - depth - 2 ? 'lava' : undefined,
    water: (depth) => (y, L) => y > L - depth ? 'water' : undefined,
    magma: () => (y, L) => y === L ? 'magma_block' : undefined,
    powder: (depth) => (y, L) => y > L - depth ? 'powder_snow' : undefined,
    campfire: () => (y, L) => y === L ? 'campfire' : undefined,
    cactus: () => (y, L) => y === L ? 'cactus' : undefined,
};

function build({ level, cover = () => 'stone', bad = null, extra = null, over = null }) {
    const levels = new Map();
    const lv = (x, z) => { const k = x * 100003 + z; let v = levels.get(k); if (v === undefined) levels.set(k, v = level(x, z)); return v; };
    const strips = new Map();
    const strip = (x, z) => { // right behind a step down of one
        const k = x * 100003 + z;
        let v = strips.get(k);
        if (v === undefined) {
            const L = lv(x, z);
            const near = SIDES.map(([dx, dz]) => lv(x + dx, z + dz) - L);
            strips.set(k, v = near.some(n => n === 1) && near.every(n => n <= 1));
        }
        return v;
    };
    const bads = new Map();
    const badAt = (x, z) => { const k = x * 100003 + z; let v = bads.get(k); if (v === undefined) bads.set(k, v = (Math.hypot(x, z) > 3 && bad?.(x, z, lv, strip)) || null); return v; };
    const at = (x, y, z) => {
        const o = over?.(x, y, z, lv, badAt);
        if (o) return o;
        const L = lv(x, z);
        if (y > L) return extra?.(x, y, z, L, badAt) ?? 'air';
        const b = badAt(x, z);
        if (b) { const text = b(y, L); if (text) return text; }
        return cover(x, y, z);
    };
    return { at, lv, strip, badAt };
}

function terraces(R, seed, { every, angle, wiggle = 0, scale = 8, start = 3, kinds = ['hole'], p = 1, seg = 4, depth = () => 4 + Math.floor(R() * 27), pillars = 0, most = 90 }) {
    const c = Math.cos(angle), s = Math.sin(angle), n = noise(seed + 17, scale), side = R() < 0.5 ? 1 : -1;
    const level = (x, z) => TOP - Math.min(most, Math.max(0, Math.floor((z * c + side * x * s + wiggle * (n(x, z) - 0.5) - start) / every + 1)));
    const chosen = kinds[Math.floor(R() * kinds.length)], d = depth();
    const fill = BAD[chosen](/hole/.test(chosen) ? d : chosen === 'lava_below' ? 1 + Math.floor(R() * 2) : 1 + Math.floor(R() * 3));
    const bad = (x, z, lv, strip) => strip(x, z) && hash(seed + 5, Math.floor(x / seg), Math.floor(z / seg)) < p ? fill : null;
    const extra = pillars ? (x, y, z, L, badAt) => y <= L + 3 && Math.hypot(x, z) > 2 && !badAt(x, z) && hash(seed + 9, x, z) < pillars ? 'oak_log' : undefined : null;
    return { ...build({ level, bad, extra }), what: `${chosen}${/hole/.test(chosen) ? d : ''} every ${every} angle ${Math.round(angle * 180 / Math.PI)} p ${p.toFixed(1)}`, fill, side };
}

const pick = (R, list) => list[Math.floor(R() * list.length)];
const between = (R, a, b) => a + R() * (b - a);
/** A good place to go near a point: not bad itself, with room. */
function place(w, x, z) {
    for (let r = 0; r < 8; r++) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const [a, b] = [Math.floor(x) + dx, Math.floor(z) + dz], L = w.lv(a, b);
        if (!w.badAt(a, b) && w.at(a, L + 1, b) === 'air' && w.at(a, L + 2, b) === 'air') return [a, L + 1, b];
    }
    return [Math.floor(x), w.lv(Math.floor(x), Math.floor(z)) + 1, Math.floor(z)];
}
const RAD = Math.PI / 180;
const HARM = ['lava', 'lava_below', 'powder', 'magma', 'campfire', 'cactus', 'water'];

export const FAMILIES = {
    // plain: a trench behind each step, crossed at any angle up to 60
    trench: (R, s) => far(terraces(R, s, { every: pick(R, [4, 5, 6, 8]), angle: between(R, 0, 60) * RAD, p: pick(R, [1, 0.5]) }), R),
    // nearly along the edges
    graze: (R, s) => far(terraces(R, s, { every: pick(R, [2, 3, 4, 5]), angle: between(R, 60, 87) * RAD, p: pick(R, [1, 0.6]) }), R),
    // steps every two or three blocks
    rows: (R, s) => far(terraces(R, s, { every: pick(R, [2, 2.5, 3]), angle: between(R, 0, 65) * RAD, p: pick(R, [1, 0.5]) }), R),
    // the same with a wriggling line
    wriggle: (R, s) => far(terraces(R, s, { every: pick(R, [2, 3, 4, 6]), angle: between(R, 0, 60) * RAD, wiggle: between(R, 4, 14), scale: pick(R, [4, 7, 12]), p: pick(R, [1, 0.5]) }), R),
    // the other way: up, with the trench right before each step
    climb: (R, s) => {
        const every = pick(R, [2, 2.5, 3, 4, 5]), angle = between(R, 0, 65) * RAD, c = Math.cos(angle), t = Math.sin(angle) * (R() < 0.5 ? 1 : -1), n = noise(s + 17, 7), wiggle = pick(R, [0, 6]), d = 4 + Math.floor(R() * 25), p = pick(R, [1, 0.5]), kind = pick(R, ['hole', 'hole', 'lava_below']), seg = 4;
        const level = (x, z) => TOP + Math.min(60, Math.max(0, Math.floor((z * c + x * t + wiggle * (n(x, z) - 0.5) - 4) / every + 1)));
        const w = build({ level, bad: (x, z, lv, strip) => strip(x, z) && hash(s + 5, Math.floor(x / seg), Math.floor(z / seg)) < p ? BAD[kind](kind === 'hole' ? d : 1) : null });
        return far({ ...w, what: `up every ${every} angle ${Math.round(angle / RAD)} ${kind}${d} p ${p}` }, R);
    },
    lava: (R, s) => far(terraces(R, s, { every: pick(R, [3, 4, 6]), angle: between(R, 0, 80) * RAD, wiggle: pick(R, [0, 6]), kinds: ['lava', 'lava_below'], p: pick(R, [1, 0.5]) }), R),
    harm: (R, s) => far(terraces(R, s, { every: pick(R, [3, 4, 6]), angle: between(R, 0, 75) * RAD, wiggle: pick(R, [0, 6]), kinds: HARM, p: pick(R, [1, 0.5, 0.3]) }), R),
    // trees round which the way bends
    wood: (R, s) => far(terraces(R, s, { every: pick(R, [3, 4, 6]), angle: between(R, 0, 70) * RAD, wiggle: pick(R, [0, 8]), kinds: ['hole', 'hole', 'lava_below'], p: pick(R, [1, 0.6]), pillars: between(R, 0.04, 0.12) }), R),
    // several goals near, so that it turns and stops at the edges
    errands: (R, s) => {
        const w = terraces(R, s, { every: pick(R, [3, 4, 5]), angle: between(R, 0, 90) * RAD, wiggle: pick(R, [0, 8]), kinds: ['hole', 'hole', 'lava_below'], p: pick(R, [1, 0.6]) });
        let x = 0, z = 0;
        const goals = Array.from({ length: 6 }, () => { const a = between(R, -100, 100) * RAD, d = between(R, 4, 13); x += Math.sin(a) * d; z = Math.max(-2, z + Math.cos(a) * d); return [...place(w, x, z), pick(R, [0.6, 1, 1.5, 3])]; });
        return { ...w, goals };
    },
    // it is told something else on the way, at any moment
    stops: (R, s) => {
        const w = terraces(R, s, { every: pick(R, [3, 4, 5]), angle: between(R, 0, 70) * RAD, wiggle: pick(R, [0, 8]), kinds: ['hole', 'hole', 'lava_below'], p: pick(R, [1, 0.6]) });
        const goals = Array.from({ length: 7 }, (_, i) => [...place(w, between(R, -14, 14), 7 + i * 5 + between(R, -6, 6)), 1]);
        return { ...w, goals, stops: Array.from({ length: 7 }, () => ({ after: Math.floor(between(R, 8, 70)), wait: pick(R, [0, 0, 1, 5, 20]) })) };
    },
    // behind somebody who turns about as they like
    follow: (R, s) => {
        const w = terraces(R, s, { every: pick(R, [3, 4, 5]), angle: between(R, 0, 70) * RAD, wiggle: pick(R, [0, 8]), kinds: ['hole', 'hole', 'lava_below'], p: pick(R, [1, 0.6]) });
        const track = [];
        let x = 0.5, z = 4.5, a = 0;
        while (track.length < 520) {
            a = R() < 0.75 ? between(R, -80, 80) * RAD : between(R, -180, 180) * RAD;
            const v = pick(R, [0.215, 0.215, 0.28]);
            for (let left = between(R, 3, 11); left > 0; left -= v) { x += Math.sin(a) * v; z += Math.cos(a) * v; const a0 = Math.floor(x), b0 = Math.floor(z); track.push(w.badAt(a0, b0) && track.length ? track.at(-1) : [x, w.lv(a0, b0) + 1, z]); }
            if (R() < 0.3) for (let i = 0; i < 25; i++) track.push(track.at(-1));
        }
        return { ...w, track, goals: [] };
    },
    // goals right behind an edge
    foot: (R, s) => {
        const w = terraces(R, s, { every: pick(R, [4, 5, 7]), angle: pick(R, [0, 0, 20, 45, 70]) * RAD, kinds: ['hole', 'hole', 'lava_below'], p: pick(R, [0.6, 0.4]), seg: pick(R, [1, 2, 3]) });
        const spots = [];
        for (let x = -9; x <= 9; x++) for (let z = 4; z < 34; z++) if (w.strip(x, z) && !w.badAt(x, z) && SIDES.some(([dx, dz]) => w.badAt(x + dx, z + dz))) spots.push([x, z]);
        const goals = Array.from({ length: 5 }, () => spots.length ? pick(R, spots) : [0, 20]).sort((a, b) => a[1] - b[1]).map(([x, z]) => [x, w.lv(x, z) + 1, z, pick(R, [0.6, 0.8, 1.2])]);
        return { ...w, goals };
    },
    // up a step and right down again, over and over, with a trench behind each step down
    hurdles: (R, s) => {
        const up = pick(R, [1, 2, 3]), flat = pick(R, [2, 3, 5]), angle = between(R, 0, 60) * RAD, c = Math.cos(angle), t = Math.sin(angle), d = 4 + Math.floor(R() * 20);
        const level = (x, z) => { const f = z * c + x * t - 4; return f < 0 ? TOP : TOP + (((f % (up + flat)) < up) ? 1 : 0); };
        const w = build({ level, bad: (x, z, lv, strip) => { const f = z * c + x * t - 4; return strip(x, z) && (f % (up + flat)) < up + 1.6 ? BAD.hole(d) : null; } });
        return far({ ...w, what: `up ${up} flat ${flat} angle ${Math.round(angle / RAD)} hole${d}` }, R);
    },
    // a crack in the ground along which it goes one down, one block wide in places and up to five in others
    ravine: (R, s) => {
        const angle = between(R, 0, 75) * RAD, c = Math.cos(angle), t = Math.sin(angle), n = noise(s + 3, 9), m = noise(s + 4, pick(R, [3, 5, 8])), d = 15 + Math.floor(R() * 15), gap = between(R, 8, 13), wide = between(R, 1, 5);
        const f = (x, z) => z * c + x * t + 5 * (n(x, z) - 0.5) - 6;
        const level = (x, z) => TOP - Math.max(0, Math.floor(f(x, z) / gap + 1));
        const w = build({ level, bad: (x, z, lv, strip) => { const g = f(x, z), k = Math.floor(g / gap); return k >= 0 && (strip(x, z) || g - k * gap < wide * (m(x, z) * 2 - 0.7)) && m(x, z) > 0.22 ? BAD.hole(d) : null; } });
        return far({ ...w, what: `ravine angle ${Math.round(angle / RAD)} hole${d}` }, R);
    },
    // hills as they grow, with cave mouths behind the steps
    caves: (R, s) => {
        const n = noise(s + 1, pick(R, [9, 13, 18])), n2 = noise(s + 2, 5), high = between(R, 6, 14), slope = between(R, 0, 0.35), d = 6 + Math.floor(R() * 24), seg = pick(R, [3, 5]), p = between(R, 0.15, 0.5);
        const level = (x, z) => Math.floor(TOP + high * (n(x, z) - n(0, 0)) + 1.5 * (n2(x, z) - n2(0, 0)) - slope * Math.max(0, z));
        const w = build({ level, cover: (x, y) => 'stone', bad: (x, z, lv, strip) => {
            const a = Math.floor(x / seg), b = Math.floor(z / seg);
            if (hash(s + 8, a, b) >= p) return null;
            if (strip(x, z)) return BAD.hole(d);
            // some are wider
            return hash(s + 9, a, b) < 0.4 && SIDES.some(([dx, dz]) => strip(x + dx, z + dz)) && lv(x, z) <= Math.min(...SIDES.map(([dx, dz]) => lv(x + dx, z + dz))) ? BAD.hole(d) : null;
        } });
        return far({ ...w, what: `hills ${high.toFixed(0)} slope ${slope.toFixed(2)} hole${d} p ${p.toFixed(1)}` }, R);
    },
    // steps of half blocks, paths and snow, with holes
    slabs: (R, s) => {
        const w0 = terraces(R, s, { every: pick(R, [2, 3, 4, 5]), angle: between(R, 0, 70) * RAD, wiggle: pick(R, [0, 8]), p: pick(R, [1, 0.6]) });
        const mode = pick(R, ['slab', 'snow', 'path']), share = between(R, 0.3, 0.9);
        const at = (x, y, z) => {
            const L = w0.lv(x, z);
            if (y === L + 1 && !w0.badAt(x, z) && hash(s + 21, mode === 'slab' ? Math.floor(x / 3) : x, mode === 'slab' ? Math.floor(z / 3) : z) < share && Math.hypot(x, z) > 2)
                return mode === 'slab' ? 'stone_slab half=bottom' : mode === 'snow' ? `snow layers=${1 + Math.floor(hash(s + 22, x, z) * 7)}` : 'air';
            if (mode === 'path' && y === L && !w0.badAt(x, z) && hash(s + 23, x, z) < share) return 'dirt_path';
            return w0.at(x, y, z);
        };
        return far({ ...w0, at, what: `${mode} ${w0.what}` }, R);
    },
    // down into a mine: a passage with a roof, round bends, with holes behind some steps
    mine: (R, s) => {
        const cells = new Map(), width = pick(R, [0, 0, 1]), every = pick(R, [1, 2, 3, 4]), p = between(R, 0.2, 0.6), d = 5 + Math.floor(R() * 20), kind = pick(R, ['hole', 'hole', 'lava_below']);
        let x = 0, z = 0, y = TOP, dir = 0;
        const dirs = [[0, 1], [1, 0], [0, 1], [-1, 0]];
        const put = (x, z, y) => { for (let a = -width; a <= width; a++) for (let b = -width; b <= width; b++) { const k = `${x + a},${z + b}`; if (!cells.has(k)) cells.set(k, y); } };
        for (let i = -2; i < 2; i++) put(0, i, y);
        const line = [];
        for (let i = 0, since = 0; i < 46; i++) {
            if (R() < 0.1 && since > 4) { dir = (dir + pick(R, [1, 3])) % 4; since = 0; }
            since++;
            x += dirs[dir][0]; z += dirs[dir][1];
            if (i > 2 && i % every === 0) y--;
            put(x, z, y);
            line.push([x, z, y]);
        }
        const level = (x, z) => cells.get(`${x},${z}`) ?? TOP + 40;
        const base = (x, z) => cells.has(`${x},${z}`);
        const w = build({ level, bad: (x, z, lv) => base(x, z) && SIDES.some(([dx, dz]) => base(x + dx, z + dz) && lv(x + dx, z + dz) === lv(x, z) + 1) && hash(s + 6, Math.floor(x / 3), Math.floor(z / 3)) < p ? BAD[kind](kind === 'hole' ? d : 2) : null });
        const at = (x, y, z) => { const L = cells.get(`${x},${z}`); return L === undefined ? 'stone' : y > L + 4 ? 'stone' : w.at(x, y, z); };
        const end = line.at(-1);
        const g = [end[0], end[2] + 1, end[1]];
        return { ...w, at, goals: [[...g, 1]], what: `mine every ${every} wide ${2 * width + 1} ${kind}${d} p ${p.toFixed(1)}` };
    },
    // down, back up, and meanwhile somebody digs behind the steps: the bot itself, or another while it is away
    dug: (R, s) => {
        const w = terraces(R, s, { every: pick(R, [4, 5, 7]), angle: between(R, 0, 50) * RAD, p: 0 });
        const d = 4 + Math.floor(R() * 12), own = R() < 0.5, p = pick(R, [1, 0.5]), end = place(w, between(R, -6, 6), 24);
        const from = place(w, 0, 0);
        const pits = [];
        for (let x = -20; x <= 20; x++) for (let z = 4; z < 34; z++) if (w.strip(x, z) && hash(s + 5, Math.floor(x / 3), Math.floor(z / 3)) < p) pits.push([x, w.lv(x, z), z]);
        // it goes round behind the pits it dug: from the top once more, by a way it did not come, or from the side
        const side = place(w, pick(R, [-12, 12]), 0);
        return { ...w, goals: [[...end, 1], [...side, 1.5], [...from, 1], [...place(w, between(R, -8, 8), 26), 1]], pits, own, depth: d, what: `dug by ${own ? 'itself' : 'another'} ${d} deep, ${w.what}` };
    },
};

function far(w, R) {
    const a = between(R, -30, 30) * RAD, d = between(R, 24, 42);
    return { ...w, goals: [[...place(w, Math.sin(a) * d, Math.cos(a) * d), 1]] };
}

/** One walk's world, set of eyes and hands, all by the seed. */
export function make(family, seed) {
    const R = rng(seed * 7919 + [...family].reduce((sum, c) => sum * 31 + c.charCodeAt(0) | 0, 7));
    const w = FAMILIES[family](R, seed);
    const late = pick(R, ['0', '0', '1', '2', '3', 'any', 'any']);
    const eyes = pick(R, [{}, {}, {}, { wide: 0.4 }, { wide: 0.48, tall: 0.27 }, { wide: 0.74, tall: 0.414 }]);
    const jerky = R() < 0.5;
    const set = { ...eyes, jerky, range: pick(R, [64, 64, 32, 12]), ...jerky && R() < 0.5 ? { near: 1500, far: 500, rays: 30 } : {} };
    const thought = pick(R, [0.2, 0.2, 0.6, 2]);
    const start = { x: 0.2 + R() * 0.6, z: 0.2 + R() * 0.6, y: w.lv(0, 0) + 1, yaw: between(R, -40, 40), pitch: pick(R, [10, 10, 0, 30, 60]) };
    return { ...w, family, seed, late, set, thought, start, turn: Math.floor(R() * 4) };
}
