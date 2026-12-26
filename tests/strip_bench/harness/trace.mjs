// node harness/trace.mjs <family> <seed> <version> [ticks before the end] [late override]: the last moments, and what it knew
import { make } from './worlds.mjs';
import { versions, walk } from './walk.mjs';
const [family, seed, v, back = 30, late, plain] = process.argv.slice(2);
const V = await versions('..');
const w = make(family, Number(seed));
if (late) w.late = late;
if (plain) { w.set = { range: 64 }; w.thought = 0.2; }
const log = [];
const r = await walk(V[v], w, { watch: (body, t) => {
    const m = t?.moves[t.index];
    log.push({ i: body.ticks, x: body.player.pos.x, y: body.player.pos.y, z: body.player.pos.z, yaw: body.yaw, pitch: body.pitch, aim: body.aim?.pitch, keys: body.keys.join('+'), ground: body.player.onGround, move: m ? `${m.type} ${m.to}` : '-', of: t ? `${t.index}/${t.moves.length}` : '', status: t?.plan?.status, look: t?.plan?.look, crossing: t?.crossing ? `${t.crossing.to.x.toFixed(1)},${t.crossing.to.z.toFixed(1)}` : '', thinking: !!t?.thinking, replan: t?.replan, t });
} });
const { sight, body } = r;
console.log(w.what, 'late', w.late, JSON.stringify(w.set), 'thought', w.thought, 'turn', w.turn, '| over', r.over, 'fall', r.fall.toFixed(1), 'health', r.health, 'reached', r.reached, r.reasons.slice(0, 2));
if (!sight) process.exit();
const { t, ...s } = sight; console.log(JSON.stringify(s));
// the ground around, seen from over it: levels less that of the cell, H for a bad column, and what the bot had in memory of the level of the strip
const [X, L, Z] = sight.cell;
const mem = body.memory;
const rows = [];
for (let z = Z - 5; z <= Z + 5; z++) { let a = '', b = ''; for (let x = X - 6; x <= X + 6; x++) {
    let lx = x, lz = z; for (let i = 0; i < w.turn; i++) [lx, lz] = [lz, -lx - 1];
    const d = w.lv(lx, lz) - L; a += `${w.badAt(lx, lz) ? '#' : ' '}${x === X && z === Z ? '*' : ''}${d}`.padStart(4);
    const k = mem.get(x, L, z); b += (k ? k.name === 'air' ? '.' : k.top !== undefined ? 'G' : k.name[0] : '?').padStart(2); }
    rows.push(`${String(z).padStart(5)} ${a}     ${b}`); }
console.log(`x from ${X - 6}. Left: level, # is bad, * where it fell. Right: what it remembers at y ${L}, ? never seen`); console.log(rows.join('\n'));
const off = sight.off;
for (const e of log.slice(Math.max(0, off - Number(back)), off + 9)) console.log(`${String(e.i).padStart(4)} ${e.x.toFixed(2)} ${(e.y - L - 1).toFixed(2)} ${e.z.toFixed(2)} ${e.ground ? 'G' : ' '} yaw ${e.yaw.toFixed(0)} pitch ${e.pitch.toFixed(0)} [${e.keys}] ${e.move} (${e.of}) ${e.status ?? ''} ${e.thinking ? 'thinks' : ''}${e.replan ? ' replan' : ''} ${e.crossing ? 'CROSSING ' + e.crossing : ''}`);
