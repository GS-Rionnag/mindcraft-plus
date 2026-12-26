// Reads a recording of trainer-mod. Session.java there writes it: change the two together.
//
//   for (const part of parts(readFileSync(file))) ...
//
// Every part has `what` and `t`, the microseconds since the recording began. Parts come in the order in which they happened on the game's thread,
// which also holds where two times are equal. A recording that was cut off, as by a crash, gives all that is whole and then no part `end`.
//
//   about      task, began (milliseconds since 1970)
//   settings   the options that change what a hand does or an eye sees. At the start and whenever one changes
//   keys       list: what the numbers of keys mean, {key: 'key.keyboard.w', does: ['key.forward']}
//   move       dx, dy in the mouse's own steps, x, y where the cursor is then. bot: whether client-mod's bot did it
//   button     button (0 left, 1 right, 2 middle), down, bot
//   key        key (a number in keys), down, bot
//   scroll     x, y, bot
//   ignored    back: the event so many before the last one never had an effect, since the game or client-mod kept it. `parts` marks nothing
//              afterwards, so who needs it before looks ahead: see replay
//   picture    the game made one: yaw, pitch as the person saw it, turned: whether the mouse turned the view for it, free: the mouse was not
//              the view's but a cursor's
//   view       yaw, pitch: the game turned the player, not the mouse
//   tick       20 a second: x, y, z, speed [x, y, z], state (see STATE), health, food, hand (0 to 8), held (see HELD: the keys as the game had them,
//              whoever pressed them), crosshair (null, {block, side, at} or {creature, id}), look {at, far}: what the middle of the picture is on
//              within 128 blocks, ground: the block stood on, headroom: blocks from the feet to what is above, or null, clock: the tick of the world
//   pause      on
//   screen     kind: '' none, inventory, crafting, furnace, chest, shulker_box, or 'other', where nothing is recorded. left, top, scale and slots
//              [[x, y]] in units of the screen, each 16 wide and high. A cursor at x is at x * pixel_width / width / scale - left there
//   slot       slot, item, count: what is in it now. slot -1 is the cursor. slots: how many there are, when it is another inventory: all are empty until told
//   broke      block, at
//   used_on    hand, worked, at, side, on, beside: the block that was clicked, and the one at that side, as they are after it
//   used       hand, worked: an item in the air, such as food
//   hit, used_on_creature      creature, id
//   end        why, events, ticks

export const FORMAT = 1;
export const STATE = ['ground', 'sprinting', 'sneaking', 'water', 'under_water', 'swimming', 'climbing', 'against_wall', 'against_ceiling', 'using', 'digging', 'riding', 'dead', 'lava', 'grazing', 'spyglass'];
export const HELD = ['forward', 'back', 'left', 'right', 'jump', 'sneak', 'sprint', 'attack', 'use'];
export const SIDES = ['down', 'up', 'north', 'south', 'west', 'east'];
const CREATURE = 7;

/** The bits of a number by name: {ground: true, sprinting: false, ...}. */
export const bits = (names, value) => Object.fromEntries(names.map((name, i) => [name, (value >> i & 1) === 1]));

class Cut extends Error {}

class Bytes {
    constructor(buffer) { Object.assign(this, { buffer, at: 0 }); }
    room(size) { if (this.at + size > this.buffer.length) throw new Cut(); }
    u8() { this.room(1); return this.buffer[this.at++]; }
    varint() {
        let value = 0, scale = 1;
        for (;;) {
            const byte = this.u8();
            value += (byte & 0x7F) * scale;
            if (byte < 0x80) return value;
            scale *= 128;
        }
    }
    signed() { const value = this.varint(); return value % 2 ? -(value + 1) / 2 : value / 2; }
    f32() { this.room(4); this.at += 4; return this.buffer.readFloatLE(this.at - 4); }
    f64() { this.room(8); this.at += 8; return this.buffer.readDoubleLE(this.at - 8); }
    text() { const size = this.varint(); this.room(size); this.at += size; return this.buffer.toString('utf8', this.at - size, this.at); }
    place() { return [this.signed(), this.signed(), this.signed()]; }
}

export function* parts(buffer) {
    const bytes = new Bytes(buffer);
    if (buffer.toString('latin1', 0, 7) !== 'MCTRAIN') throw new Error('This is not a recording.');
    if (buffer[7] !== FORMAT) throw new Error(`This recording is of format ${buffer[7]}, and this program reads ${FORMAT}.`);
    bytes.at = 8;
    const names = [null];
    const now = { yaw: NaN, pitch: NaN, x: NaN, y: NaN };
    let t = 0;
    let tick = { x: 0, y: 0, z: 0, speed: [0, 0, 0], state: 0, health: 0, food: 0, hand: 0, crosshair: null, look: { at: null, far: 0 }, ground: null, headroom: null, held: 0, clock: 0 };
    const timed = () => { t += bytes.varint(); };
    try {
        while (bytes.at < buffer.length) {
            const kind = bytes.u8();
            const bot = kind >= 0x10 && kind < 0x1A && kind % 2 === 1;
            switch (kind) {
                case 0x01: yield { what: 'about', t, ...JSON.parse(bytes.text()) }; break;
                case 0x02: yield { what: 'settings', t, ...JSON.parse(bytes.text()) }; break;
                case 0x03: yield { what: 'keys', t, list: JSON.parse(bytes.text()) }; break;
                case 0x04: names.push(bytes.text()); break;
                case 0x10: case 0x11: {
                    timed();
                    const dx = bytes.signed(), dy = bytes.signed();
                    now.x += dx;
                    now.y += dy;
                    yield { what: 'move', t, dx, dy, x: now.x, y: now.y, bot };
                    break;
                }
                case 0x12: case 0x13: {
                    timed();
                    const x = bytes.f64(), y = bytes.f64(), dx = x - now.x, dy = y - now.y;
                    Object.assign(now, { x, y });
                    yield { what: 'move', t, dx, dy, x, y, bot };
                    break;
                }
                case 0x14: case 0x15: timed(); yield { what: 'button', t, button: bytes.u8(), down: bytes.u8() === 1, bot }; break;
                case 0x16: case 0x17: timed(); yield { what: 'key', t, key: bytes.varint(), down: bytes.u8() === 1, bot }; break;
                case 0x18: case 0x19: timed(); yield { what: 'scroll', t, x: bytes.f32(), y: bytes.f32(), bot }; break;
                case 0x1A: yield { what: 'ignored', t, back: bytes.varint() }; break;
                case 0x1B: now.x = bytes.f64(); now.y = bytes.f64(); break;
                case 0x20: case 0x23: timed(); yield { what: 'picture', t, yaw: now.yaw, pitch: now.pitch, turned: false, free: kind === 0x23 }; break;
                case 0x21: timed(); now.yaw = bytes.f32(); now.pitch = bytes.f32(); yield { what: 'picture', t, yaw: now.yaw, pitch: now.pitch, turned: true, free: false }; break;
                case 0x22: now.yaw = bytes.f32(); now.pitch = bytes.f32(); yield { what: 'view', t, yaw: now.yaw, pitch: now.pitch }; break;
                case 0x30: {
                    timed();
                    const news = bytes.varint();
                    const is = (bit) => (news & bit) !== 0;
                    tick = { ...tick, clock: tick.clock + 1 };
                    if (is(1)) Object.assign(tick, { x: bytes.f64(), y: bytes.f64(), z: bytes.f64() });
                    if (is(2)) tick.speed = [bytes.f32(), bytes.f32(), bytes.f32()];
                    if (is(4)) tick.state = bytes.varint();
                    if (is(8)) tick.health = bytes.f32();
                    if (is(16)) tick.food = bytes.u8();
                    if (is(32)) tick.hand = bytes.u8();
                    if (is(64)) {
                        const name = bytes.varint(), side = bytes.u8();
                        tick.crosshair = !name ? null : side === CREATURE ? { creature: names[name], id: bytes.varint() } : { block: names[name], side: SIDES[side], at: bytes.place() };
                    }
                    if (is(128)) tick.look = { at: names[bytes.varint()], far: bytes.f32() };
                    if (is(256)) tick.ground = names[bytes.varint()];
                    if (is(512)) { const room = bytes.u8(); tick.headroom = room === 255 ? null : room / 16; }
                    if (is(1024)) tick.held = bytes.varint();
                    if (is(2048)) tick.clock = bytes.signed();
                    yield { what: 'tick', t, ...tick, yaw: now.yaw, pitch: now.pitch };
                    break;
                }
                case 0x31: timed(); yield { what: 'pause', t, on: bytes.u8() === 1 }; break;
                case 0x32: {
                    timed();
                    const screen = { what: 'screen', t, kind: bytes.text() };
                    if (screen.kind !== '' && screen.kind !== 'other') {
                        Object.assign(screen, { left: bytes.signed(), top: bytes.signed(), scale: bytes.varint() });
                        screen.slots = Array.from({ length: bytes.varint() }, () => [bytes.signed(), bytes.signed()]);
                    }
                    yield screen;
                    break;
                }
                case 0x33: {
                    const slot = bytes.signed(), item = names[bytes.varint()], count = bytes.varint();
                    yield slot === -2 ? { what: 'slot', t, slots: count } : { what: 'slot', t, slot, item, count };
                    break;
                }
                case 0x34: timed(); yield { what: 'broke', t, block: names[bytes.varint()], at: bytes.place() }; break;
                case 0x35: timed(); yield { what: 'used_on', t, hand: bytes.u8(), worked: bytes.u8() === 1, at: bytes.place(), side: SIDES[bytes.u8()], on: names[bytes.varint()], beside: names[bytes.varint()] }; break;
                case 0x36: timed(); yield { what: 'used', t, hand: bytes.u8(), worked: bytes.u8() === 1 }; break;
                case 0x37: case 0x38: timed(); yield { what: kind === 0x37 ? 'hit' : 'used_on_creature', t, creature: names[bytes.varint()], id: bytes.varint() }; break;
                case 0x7F: timed(); yield { what: 'end', t, why: bytes.text(), events: bytes.varint(), ticks: bytes.varint() }; return;
                default: throw new Error(`The recording is damaged at byte ${bytes.at - 1}: there is no part ${kind}.`);
            }
        }
    } catch (cut) {
        if (!(cut instanceof Cut)) throw cut;
    }
}

/** Whether every event of the hands is there: the end says how many there were. @returns {{whole: boolean, events: number, end: object|null}} */
export function count(all) {
    let events = 0, end = null;
    for (const part of all) {
        if (['move', 'button', 'key', 'scroll'].includes(part.what)) events++;
        if (part.what === 'end') end = part;
    }
    return { whole: end?.events === events, events, end };
}

const f32 = Math.fround;

/**
 * Makes the view anew from the mouse alone, as the game does, and compares it with the view that was recorded. This shows that no movement is
 * missing and none is there twice: one step of the mouse is 0.15 degrees at the usual sensitivity.
 * @returns {{pictures: number, turned: number, ticks: number, worst: number, worst_tick: number, given: number}} the largest error in degrees. The view is followed over the
 *   whole recording and taken from it anew only where the game set it (given: how often)
 */
export function replay(all) {
    const said = { pictures: 0, turned: 0, ticks: 0, worst: 0, worst_tick: 0, given: 0 };
    let settings = null, yaw = NaN, pitch = NaN;
    let numbered = 0;
    let waiting = []; // movements since the last picture
    const off = (part) => Math.max(Math.abs(part.yaw - yaw), Math.abs(part.pitch - pitch));
    for (const part of all) {
        if (part.what === 'settings') settings = part;
        else if (part.what === 'move') waiting.push({ number: numbered++, ...part });
        else if (['button', 'key', 'scroll'].includes(part.what)) numbered++;
        else if (part.what === 'ignored') waiting = waiting.filter(move => move.number !== numbered - 1 - part.back);
        else if (part.what === 'view') {
            ({ yaw, pitch } = part);
            said.given++;
        } else if (part.what === 'picture') {
            said.pictures++;
            if (part.turned) said.turned++;
            let dx = 0, dy = 0;
            for (const move of waiting) { dx += move.dx; dy += move.dy; }
            waiting = [];
            if (part.free || dx === 0 && dy === 0) { /* it stays */ }
            else if (settings.smooth) ({ yaw, pitch } = part); // the smooth camera goes on by itself. Nobody plays with it
            else {
                const feel = settings.sensitivity * 0.6000000238418579 + 0.20000000298023224;
                const step = feel ** 3 * 8;
                const turnX = dx * step * (settings.invert_x ? -1 : 1), turnY = dy * step * (settings.invert_y ? -1 : 1);
                yaw = f32(yaw + f32(f32(turnX) * f32(0.15)));
                pitch = Math.min(90, Math.max(-90, f32(pitch + f32(f32(turnY) * f32(0.15)))));
            }
            said.worst = Math.max(said.worst, off(part));
        } else if (part.what === 'tick') {
            said.ticks++;
            said.worst_tick = Math.max(said.worst_tick, off(part));
        }
    }
    return said;
}
