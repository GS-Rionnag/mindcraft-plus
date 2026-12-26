import { setImmediate } from 'node:timers';
import { Body, World, clock, rng, viewOf, kindOf } from './sim.mjs';

class Stopped extends Error {}

const spin = (turn, [x, y, z]) => { for (let i = 0; i < turn; i++) [x, z] = [-z, x]; return [x, y, z]; };
const spinCell = (turn, x, z) => { for (let i = 0; i < turn; i++) [x, z] = [-z - 1, x]; return [x, z]; };
const backCell = (turn, x, z) => { for (let i = 0; i < turn; i++) [x, z] = [z, -x - 1]; return [x, z]; };

/** Whether any part of a cell can be seen from a place, in a picture so wide and tall, or (without that) looking any way. */
export function shows(world, [cx, cy, cz], at, wide, tall) {
    const v = viewOf(at.x, at.y, at.z, at.yaw, at.pitch);
    const probe = { world, set: {} };
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) for (let k = 0; k < 5; k++) {
        const p = [cx + 0.02 + i * 0.24, cy + 0.02 + j * 0.24, cz + 0.02 + k * 0.24];
        const t = [p[0] - v.ex, p[1] - v.ey, p[2] - v.ez], length = Math.hypot(...t);
        if (wide) {
            const depth = t[0] * v.f[0] + t[1] * v.f[1] + t[2] * v.f[2];
            if (depth <= 0 || Math.abs(t[0] * v.r[0] + t[2] * v.r[2]) > depth * wide || Math.abs(t[0] * v.u[0] + t[1] * v.u[1] + t[2] * v.u[2]) > depth * tall) continue;
        }
        let seen = false;
        Body.prototype._ray.call(probe, v.ex, v.ey, v.ez, t[0] / length, t[1] / length, t[2] / length, length, (x, y, z, kind, hit) => { seen = x === cx && y === cy && z === cz; return seen || Body.stops(kind, hit); });
        if (seen) return true;
    }
    return false;
}

export async function walk(V, w, { watch } = {}) {
    clock.at = 1.7e12; clock.think = 0; clock.thought = w.thought;
    const { turn } = w;
    const world = new World((X, y, Z) => { const [x, z] = backCell(turn, X, Z); return w.at(x, y, z); });
    const [sx, sy, sz] = spin(turn, [w.start.x, w.start.y, w.start.z]);
    const random = rng(w.seed * 31 + 7);
    const late = w.late === 'any' ? () => Math.floor(random() * 4) : () => Number(w.late);
    const body = new Body(world, V.WorldMemory, { x: sx, y: sy, z: sz, yaw: w.start.yaw + 90 * turn, pitch: w.start.pitch }, { ...w.set, late }, rng(w.seed * 77 + 3));
    const limit = w.track ? w.track.length + 60 : w.goals.length > 1 ? 1500 : 700;
    let stop_at = Infinity, over = null, done = false;
    const walkers = []; globalThis.__traveller = null;
    const notes = [], known = new Map(); // what kind of move it was at, and since when each cell is known
    body.memory.on('changed', () => {});
    const learn_of = body.memory.learn.bind(body.memory);
    body.memory.learn = (event) => { for (let i = 0; i < event.cells.length; i += 4) { const k = `${event.cells[i + 1]},${event.cells[i + 2]},${event.cells[i + 3]}`; if (!known.has(k)) known.set(k, body.ticks); } learn_of(event); };
    const ctx = {
        body, check() {},
        async nextState() {
            const state = await body.nextState();
            if (over) throw new Stopped(over);
            if (body.ticks >= stop_at) throw new Stopped('told to stop');
            return state;
        },
    };
    body.on_tick = () => {
        if (body.dead) over ??= 'dead';
        if (body.falls.at(-1)?.fall > 3.01) over ??= 'fell';
        if (body.harms.some(h => h.what === 'lava')) over ??= 'lava';
        if (body.ticks >= limit) over ??= 'time';
        const t = globalThis.__traveller, m = t?.moves[t.index];
        if (t && t !== walkers.at(-1)) walkers.push(t);
        notes.push(m ? m.type : t ? 'end' : '');
        watch?.(body, t, w);
    };
    const go = (goal, radius) => V.travel(ctx, typeof goal === 'function' ? goal : () => { const [x, y, z] = spin(turn, [goal[0] + 0.5, goal[1], goal[2] + 0.5]); return { x, y, z, radius }; });
    let reached = 0;
    const reasons = [];
    const play = async () => {
        await ctx.nextState();
        if (w.track) {
            const friend = () => { const [x, y, z] = spin(turn, w.track[Math.min(body.ticks, w.track.length - 1)]); return { x, y, z, radius: 2.5 }; };
            while (body.ticks < w.track.length) {
                const { reason } = await go(friend);
                if (reason) reasons.push(reason); else reached++;
                for (let i = 0; i < 4; i++) await ctx.nextState();
            }
            return;
        }
        for (let i = 0; i < w.goals.length; i++) {
            const goal = w.goals[i];
            if (w.pits && i === 1) dig();
            const stop = w.stops?.[i];
            stop_at = stop ? body.ticks + stop.after : Infinity;
            try {
                const { reason } = await go(goal, goal[3] ?? 1);
                if (reason) reasons.push(reason); else reached++;
            } catch (error) {
                if (!(error instanceof Stopped) || over) throw error;
                stop_at = Infinity;
                await body.hold([]);
                for (let n = 0; n < stop.wait; n++) await ctx.nextState();
            }
        }
        stop_at = Infinity;
        for (let i = 0; i < 12; i++) await ctx.nextState(); // comes to a stand
    };
    const dig = () => {
        const learn = (cells, name) => body.memory.learn({ world: 'sim', dimension: 'overworld', types: [kindOf(name).seen], cells: cells.flatMap(at => [0, ...at]) });
        for (const [px, L, pz] of w.pits) {
            const [X, Z] = spinCell(turn, px, pz);
            const { pos } = body.player;
            if (Math.hypot(X + 0.5 - pos.x, Z + 0.5 - pos.z) < 3) continue;
            if (w.own) { learn([[X, L, Z], [X, L - 1, Z]], 'stone'); learn([[X, L, Z], [X, L - 1, Z]], 'air'); }
            for (let y = L; y > L - w.depth; y--) world.set(X, y, Z, 'air');
        }
    };
    const playing = play().then(() => { done = true; }, error => { done = true; if (!(error instanceof Stopped)) throw error; });
    while (!done) {
        body.tick();
        await new Promise(resolve => { setImmediate(resolve); });
        if (body.ticks > limit + 5) break;
    }
    await playing;
    const fall = body.falls.filter(f => f.fall > 3.01).at(-1);
    const lava = body.harms.find(h => h.what === 'lava');
    const harm = {};
    for (const h of body.harms) harm[h.what] = (harm[h.what] ?? 0) + h.points;
    const event = fall ?? lava;
    let sight = null;
    if (event) {
        const [X, Z] = [Math.floor(event.x), Math.floor(event.z)];
        const [x, z] = backCell(turn, X, Z), L = w.lv(x, z);
        sight = { cell: [X, L, Z], local: [x, L, z], strip: w.strip?.(x, z) ?? null, bad: !!w.badAt?.(x, z) };
        // when it left the ground
        let off = body.trace.length - 1;
        while (off > 0 && !(body.trace[off].on_ground && body.trace[off].y > L + 0.4)) off--;
        const last = body.trace[off], before = body.trace[Math.max(0, off - 1)];
        sight.speed = Math.hypot(last.x - before.x, last.z - before.z);
        sight.off = off;
        sight.keys = last.keys;
        sight.pitch = last.pitch;
        sight.move = notes[off];
        const at_known = known.get(sight.cell.join());
        sight.known = at_known === undefined ? null : at_known - 1 - off; // states before it left the ground
        // any column the body was over on its way down, for any of the ways it was on in this walk
        const under = new Set();
        for (let i = off; i < body.trace.length; i++) for (const dx of [-0.3, 0.3]) for (const dz of [-0.3, 0.3]) under.add(`${Math.floor(body.trace[i].x + dx)},${L},${Math.floor(body.trace[i].z + dz)}`);
        const holes = [...under].filter(k => { const [a, , c] = k.split(',').map(Number); return world.kind(a, L, c).boxes.length === 0 && world.kind(a, L + 1, c).air; });
        sight.guessed = walkers.some(t => t.guesses?.has(sight.cell.join()));
        sight.guessed_near = walkers.some(t => holes.some(k => t.guesses?.has(k)));
        // was the way at the end, as planned, still leading over a hole that had been seen by then
        const now = walkers.at(-1);
        sight.stale = !!now?.moves?.some(({ to }) => { const b = body.memory.get(to[0], to[1] - 1, to[2]); return now.guesses?.has(`${to[0]},${to[1] - 1},${to[2]}`) && b && (b.top === undefined); });
        const { wide, tall } = body.set;
        sight.own = sight.usual = sight.any = 0;
        sight.own_first = sight.any_first = null;
        for (let i = Math.max(0, off - 80); i <= off; i++) {
            const at = body.trace[i];
            if (shows(world, sight.cell, at, wide, tall)) { sight.own++; sight.own_first ??= i - off; }
            if (shows(world, sight.cell, at, 1.24, 0.7)) sight.usual++;
            if (shows(world, sight.cell, at)) { sight.any++; sight.any_first ??= i - off; }
        }
    }
    const end = body.trace.at(-1);
    return { over, reached, of: w.track ? 1 : w.goals.length, ticks: body.ticks, health: body.health, fall: fall?.fall ?? 0, lava: !!lava, harm, dead: body.dead, reasons, sight, end: [end.x, end.y, end.z], body, world };
}

export async function versions(root) {
    const all = {};
    for (const name of (process.env.VS ?? 'main,fin').split(',')) {
        const { travel } = await import(`${root}/${name}/src/body/skills/travel.js`);
        const { WorldMemory } = await import(`${root}/${name}/src/body/memory.js`);
        all[name] = { travel, WorldMemory };
    }
    return all;
}
