import { lineOver } from './ground.js';
import { flatDistance } from './look.js';

// Passing a creature at some distance without a stop: the way is shifted sideways, over ground that was seen, and comes
// back by itself once the creature is behind.

const FAR = 16; // blocks ahead from which it matters
const SEEN_MS = 1000; // where a creature was longer ago says little
const SPRINT = 0.281; // blocks a tick
const STEEPEST = 0.7; // blocks sideways for one ahead: more costs speed, and looks like a dodge
const ROOM = 0.08; // kept from corners, as the walk itself does
const AFTER = 3; // blocks that must be free beyond the creature
const LEVEL = 0.1;
const NEAR = 3; // blocks before they are level, from which the ground beyond the creature has to be seen too
const GETS_ACROSS = 0.4; // blocks sideways for one ahead that it really makes, from a run straight on
const WAITS = 6; // blocks before they are level, until which it waits to see the ground on the nearer side

/** Finds where to head for so as to pass creatures at a distance. */
export class Aside {
    constructor(world, memory) {
        this.world = world;
        this.memory = memory;
        this.tracks = new Map(); // by id: {x, z, seen_at, states, speed, side}
    }

    /**
     * @param {{x, y, z}} state - where the feet are.
     * @param {{x, z}} to - where the walk heads for.
     * @param {number} speed - blocks a tick.
     * @param {{id: number, room: number}[]} past - whom to pass, and how far from it.
     * @returns {{x, z} | null} where to head for instead, or null to go straight on.
     */
    point(state, to, speed, past) {
        const length = flatDistance(to, state);
        if (length < 1) return null;
        const way = { x: (to.x - state.x) / length, z: (to.z - state.z) / length };
        const near = past.map(({ id, room }) => this._track(state, way, id, room)).filter(who => who && who.along > 0.3 && who.along < Math.min(FAR, length + 1))
            .sort((a, b) => a.along - b.along);
        return near.length ? this._past(state, way, Math.max(speed, SPRINT * 0.7), near[0]) : null;
    }

    /** Where a creature is, seen from the way, and how fast it comes. */
    _track(state, way, id, room) {
        const seen = this.memory.entity(id);
        if (!seen || Date.now() - seen.seen_at > SEEN_MS) return null;
        const track = this.tracks.get(id) ?? { x: seen.x, z: seen.z, seen_at: seen.seen_at, states: 0, speed: 0, side: 0 };
        this.tracks.set(id, track);
        track.states++;
        if (seen.seen_at !== track.seen_at) {
            track.speed = Math.min(flatDistance(track, seen) / track.states, SPRINT);
            Object.assign(track, { x: seen.x, z: seen.z, seen_at: seen.seen_at, states: 0 });
        }
        const [x, z] = [seen.x - state.x, seen.z - state.z];
        return { track, room, along: x * way.x + z * way.z, beside: x * way.z - z * way.x };
    }

    _past(state, way, speed, { track, room, along, beside }) {
        const ahead = along / (speed + track.speed) * speed; // blocks until they are level with each other
        const steepest = STEEPEST * ahead;
        const shifted = (side, part) => {
            // it goes for the player, so it comes along to that side
            const follows = Math.min(track.speed / speed * Math.abs(beside + side * room), 1);
            return Math.max(-steepest, Math.min(steepest, beside + side * (room + follows) * part));
        };
        let unseen = false;
        const free = (side) => {
            // with less space it passes closer. Less of the whole shift could lead right to the creature
            for (const part of [1, 0.75, 0.5]) {
                const shift = shifted(side, part);
                if (shift * side <= 0) return {}; // far enough from the straight way as it is
                const point = this._at(state, way, Math.max(ahead, 1.5), shift);
                const there = this._line(state, state, point);
                const beyond = this._line(state, point, { x: point.x + way.x * AFTER, z: point.z + way.z * AFTER });
                // what lies beyond comes in view on the way there, and this is asked again at every step
                if (there.level && (beyond.level || beyond.unseen && ahead > NEAR)) return { point };
                unseen ||= (there.level || there.unseen) && (beyond.level || beyond.unseen);
            }
            return null;
        };
        const sides = track.side ? [track.side] : beside > 0 ? [-1, 1] : [1, -1]; // the shorter way round first. Once begun it stays
        for (const side of sides) {
            // across in front of the creature only when that leaves more room than to run straight on
            if (!track.side && beside * side > 0.3 && ahead * GETS_ACROSS - Math.abs(beside) < Math.abs(beside)) continue;
            const found = free(side);
            // the other side leads across in front of the creature, and that takes longer than one more look at this one
            if (!found && unseen && ahead > WAITS) return null;
            if (!found) continue;
            if (found.point) track.side = side;
            return found.point ?? null;
        }
        return null;
    }

    _at({ x, z }, way, ahead, shift) {
        return { x: x + way.x * ahead + way.z * shift, z: z + way.z * ahead - way.x * shift };
    }

    _line({ y }, from, to) {
        const line = lineOver(this.world, { x: from.x, y, z: from.z }, to, ROOM);
        return { level: !line.problem && !line.rises.length && Math.abs(line.floor - y) < LEVEL, unseen: line.unseen };
    }
}
