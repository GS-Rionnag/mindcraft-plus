import { TaskRunner } from '../../../src/body/task_runner.js';
import { TASKS } from '../../../src/body/skills/index.js';
import { SimBody } from './sim_body.js';

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const yawTo = (a, b) => Math.atan2(-(b.x - a.x), b.z - a.z) * 180 / Math.PI;

/** As HitPoint.java, for a creature 0.6 wide: the yaw that is on it with the least turning. */
function nearestYaw({ x, z }, yaw, inside) {
    const half = 0.3 - inside, to = yawTo({ x: 0, z: 0 }, { x, z });
    const corners = [-half, half].flatMap(dx => [-half, half].map(dz => wrap(yawTo({ x: 0, z: 0 }, { x: x + dx, z: z + dz }) - to)));
    const off = wrap(yaw - to);
    return yaw + Math.min(Math.max(off, Math.min(...corners)), Math.max(...corners)) - off;
}

/** The simulated player with creatures about it, and with turns that vary as those of the mod do. */
const NEAR = 0.05; // blocks, as in Motor.java

export class PassingBody extends SimBody {
    /** @param {Object[]} entities - {id, type, x, y, z, height}, which on_move can move */
    constructor(world, start, entities = [], seed = 1) {
        super(world, start);
        this.creatures = entities;
        this.seed = seed;
        this.ticks = 0;
        this.sent = []; // {tick, op, params}, all that went to the client
        this.strikes = 0;
        this.went = [0, 0]; // in the last tick
        this.charge = 1;
        this.bitten = []; // {tick, id}, the blows of creatures
        this.struck = []; // {tick, id, away, off}
        this._vary();
    }

    random() {
        this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
        return this.seed / 2 ** 32;
    }

    _vary() {
        const k = 9 + 4 * this.random();
        this.stiff = [k, k * (0.75 + 0.4 * this.random())];
        this.top = 240 + 160 * this.random();
    }

    tick() {
        if (!this.creatures) return super.tick(); // the first is before the constructor is done
        this.ticks++;
        if (this.ticks % 4 === 0) this.report();
        const { x, z } = this.player.pos;
        super.tick();
        this.went = [this.player.pos.x - x, this.player.pos.z - z];
        this.charge = Math.min(1, this.charge + 0.08); // a sword takes 12.5 ticks
        for (const mob of this.creatures) this._walk(mob);
        this._strike();
    }

    /** A creature with a speed walks to the player. One that was hit flies on first. */
    _walk(mob) {
        const { pos } = this.player;
        const away = Math.hypot(pos.x - mob.x, pos.z - mob.z);
        const before = [mob.x, mob.z];
        if (mob.flies > 0) {
            mob.flies--;
            mob.x += mob.push[0];
            mob.z += mob.push[1];
        } else if (mob.speed && away < 16 && away > 0.8) {
            mob.x += (pos.x - mob.x) / away * mob.speed / 20;
            mob.z += (pos.z - mob.z) / away * mob.speed / 20;
        }
        this._bite(mob);
        mob.moves = [mob.x - before[0], mob.z - before[1]];
    }

    /** One that comes at the player hits from as near as husks did in the game, once a second. */
    _bite(mob) {
        if (!mob.speed || mob.flies > 0 || this.ticks < (mob.ready ?? 0)) return;
        if (Math.hypot(this.player.pos.x - mob.x, this.player.pos.z - mob.z) > 1.6) return;
        mob.ready = this.ticks + 20;
        this.bitten.push({ tick: this.ticks, id: mob.id });
    }

    /** As canStrike in Motor.java: one click, with the view on the middle of the creature, or all but. */
    _strike() {
        const { aim } = this;
        const mob = aim?.strike && this.has_control && this.creatures.find(({ id }) => id === aim.id);
        if (!mob || this.charge < 0.95) return;
        const { pos } = this.player;
        const eye = [pos.x, pos.y + 1.62, pos.z], way = this._forward();
        const { part } = aim, wide = 0.3 * part.width + NEAR;
        let from = 0, to = 2.9;
        [[mob.x - wide, mob.x + wide], [mob.y + part.from * mob.height - NEAR, mob.y + part.to * mob.height + NEAR], [mob.z - wide, mob.z + wide]].forEach(([low, high], axis) => {
            const ends = [(low - eye[axis]) / way[axis], (high - eye[axis]) / way[axis]].sort((a, b) => a - b);
            from = Math.max(from, ends[0]);
            to = Math.min(to, ends[1]);
        });
        if (from > to) return;
        aim.strike = false;
        this.strikes++;
        this.charge = 0;
        this.struck.push({ tick: this.ticks, id: mob.id, away: from, high: (eye[1] + way[1] * from - mob.y) / mob.height });
        const flat = Math.hypot(way[0], way[2]);
        Object.assign(mob, { flies: 8, push: [way[0] / flat * 0.28, way[2] / flat * 0.28] }); // 2.2 blocks, as measured in the game
    }

    _state() {
        return { ...super._state(), strikes: this.strikes, charge: this.charge };
    }

    /** Tells the memory of the creatures in view, as Seen.java does every fourth tick. */
    report() {
        const eye = [this.player.pos.x, this.player.pos.y + 1.62, this.player.pos.z];
        const entities = this.creatures.filter(({ x, y, z, height }) => {
            const to = [x - eye[0], y + height / 2 - eye[1], z - eye[2]];
            const length = Math.hypot(...to);
            const yaw = wrap(yawTo({ x: eye[0], z: eye[2] }, { x, z }) - this.yaw);
            if (Math.abs(yaw) > 50 || length > 60) return false;
            let clear = true;
            this._ray(to.map(v => v / length), length - 0.5, (cell, kind, hit) => { if (hit) clear = false; return hit; });
            return clear;
        }).map(({ id, type, x, y, z, height }) => ({ id, type, x, y, z, height }));
        this.memory.learn({ world: 'sim', dimension: 'overworld', types: [], cells: [], entities });
    }

    /** As AimCurve.java, without its rest. */
    _turn() {
        this.aimed = false;
        if (!this.aim || !this.has_control) return;
        const [yaw, pitch, rate = 0] = this._aimAngles();
        if (this.was === undefined || Math.hypot(wrap(yaw - this.was[0]), pitch - this.was[1]) > 8) this._vary();
        this.was = [yaw, pitch];
        for (let i = 0; i < 12; i++) {
            const off = [wrap(yaw - rate * 0.05 * (11 - i) / 12 - this.yaw), pitch - this.pitch];
            for (const a of [0, 1]) this.speed[a] += (this.stiff[a] ** 2 * off[a] + 2 * this.stiff[a] * ((a ? 0 : rate) - this.speed[a])) * 0.05 / 12;
            const fast = Math.hypot(...this.speed);
            if (fast > this.top) this.speed = this.speed.map(v => v * this.top / fast);
            this.yaw += this.speed[0] * 0.05 / 12;
            this.pitch += this.speed[1] * 0.05 / 12;
        }
        this.aimed = Math.hypot(wrap(yaw - this.yaw), pitch - this.pitch) < 0.6;
    }

    _aimAngles() {
        const { pos } = this.player;
        const mob = this.aim.id !== undefined && this.creatures.find(({ id }) => id === this.aim.id);
        if (mob) { // aimed ahead, as Motor.java does
            const [mx, mz] = mob.moves ?? [0, 0];
            const rel = { x: mob.x - pos.x, z: mob.z - pos.z }, moves = { x: mx - this.went[0], z: mz - this.went[1] };
            // where it is when the game looks at the click, and how fast it goes past
            const at = (ticks) => nearestYaw({ x: rel.x + moves.x * ticks, z: rel.z + moves.z * ticks }, this.yaw, 0.3 * (1 - this.aim.part.width));
            const yaw = at(1);
            const down = (part) => Math.atan2(1.62 - part * mob.height, Math.max(Math.hypot(rel.x, rel.z) - 0.2, 0.3)) * 180 / Math.PI;
            return [yaw, Math.min(Math.max(this.pitch, down(this.aim.part.to)), down(this.aim.part.from)), wrap(at(2) - yaw) * 20];
        }
        const { point } = this.aim;
        if (!point) return [this.aim.yaw, this.aim.pitch];
        return [yawTo(pos, point), Math.atan2(pos.y + 1.62 - point.y, Math.hypot(point.x - pos.x, point.z - pos.z)) * 180 / Math.PI];
    }

    aimAt(point) { this.sent.push({ tick: this.ticks, op: 'aimAt', params: point }); return super.aimAt(point); }
    aimAlong(yaw, pitch) { this.sent.push({ tick: this.ticks, op: 'aimAlong', params: { yaw, pitch } }); return super.aimAlong(yaw, pitch); }
    aimAtCreature(id, { strike, part }) {
        this.sent.push({ tick: this.ticks, op: 'aimAtCreature', params: { id, strike } });
        return this._act(() => { this.aim = { id, strike, part }; });
    }
    hold(keys) { this.sent.push({ tick: this.ticks, op: 'hold', params: keys }); return super.hold(keys); }

    /** The owner touches the mouse: every key is let go first, as in the mod. */
    owner() {
        this.keys = [];
        this.aim = null;
        this.speed = [0, 0];
        this.has_control = false;
        this.emit('control', { bot: false, reason: 'input' });
    }
}

const runners = new WeakMap();
export const runnerOf = (body) => runners.get(body);

/** Lets the world of a run that ended go on until something else is over too. */
export async function until(body, promise) {
    body.running = true;
    body._run().catch(error => { body.failed = error; });
    try {
        return await promise;
    } finally {
        body.stop();
    }
}

/** Plays one goTo as a driver asks for it. @returns {{result, body, runner, looks}} */
export async function play(world, { start, entities = [], seed, params, on_tick, tasks = TASKS }) {
    const body = new PassingBody(world, start, entities, seed);
    body.on_tick = on_tick;
    const runner = new TaskRunner(body, tasks);
    runners.set(body, runner);
    const running = runner.run('goTo', params, { name: 'test' });
    const run = runner.current;
    try {
        const result = await running;
        return { result, body, runner, looks: run.looks };
    } finally {
        body.stop();
    }
}
