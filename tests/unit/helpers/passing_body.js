import { TaskRunner } from '../../../src/body/task_runner.js';
import { TASKS } from '../../../src/body/skills/index.js';
import { SimBody } from './sim_body.js';

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const yawTo = (a, b) => Math.atan2(-(b.x - a.x), b.z - a.z) * 180 / Math.PI;

/** The simulated player with creatures about it, and with turns that vary as those of the mod do. */
export class PassingBody extends SimBody {
    /** @param {Object[]} entities - {id, type, x, y, z, height}, which on_move can move */
    constructor(world, start, entities = [], seed = 1) {
        super(world, start);
        this.creatures = entities;
        this.seed = seed;
        this.ticks = 0;
        this.sent = []; // {tick, op, params}, all that went to the client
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
        this.ticks++;
        if (this.ticks % 4 === 0) this.report();
        super.tick();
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
        const [yaw, pitch] = this._aimAngles();
        if (this.was === undefined || Math.hypot(wrap(yaw - this.was[0]), pitch - this.was[1]) > 8) this._vary();
        this.was = [yaw, pitch];
        for (let i = 0; i < 12; i++) {
            const off = [wrap(yaw - this.yaw), pitch - this.pitch];
            for (const a of [0, 1]) this.speed[a] += (this.stiff[a] ** 2 * off[a] - 2 * this.stiff[a] * this.speed[a]) * 0.05 / 12;
            const fast = Math.hypot(...this.speed);
            if (fast > this.top) this.speed = this.speed.map(v => v * this.top / fast);
            this.yaw += this.speed[0] * 0.05 / 12;
            this.pitch += this.speed[1] * 0.05 / 12;
        }
        this.aimed = Math.hypot(wrap(yaw - this.yaw), pitch - this.pitch) < 0.6;
    }

    _aimAngles() {
        const { point } = this.aim;
        if (!point) return [this.aim.yaw, this.aim.pitch];
        const { pos } = this.player;
        return [yawTo(pos, point), Math.atan2(pos.y + 1.62 - point.y, Math.hypot(point.x - pos.x, point.z - pos.z)) * 180 / Math.PI];
    }

    aimAt(point) { this.sent.push({ tick: this.ticks, op: 'aimAt', params: point }); return super.aimAt(point); }
    aimAlong(yaw, pitch) { this.sent.push({ tick: this.ticks, op: 'aimAlong', params: { yaw, pitch } }); return super.aimAlong(yaw, pitch); }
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
