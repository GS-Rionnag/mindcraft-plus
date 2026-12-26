import { readFileSync } from 'node:fs';
const rows = process.argv.slice(2).flatMap(f => readFileSync(f, 'utf8').trim().split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l)));
const by = new Map(rows.map(r => [`${r.family} ${r.seed} ${r.v}`, r]));
for (const r of by.values()) if (r.fall > 3.01 || r.lava) { const o = by.get(`${r.family} ${r.seed} ${r.v === 'new' ? 'main' : 'new'}`); const e = r.eyes, s = r.sight;
    console.log(`${r.v.padEnd(4)} ${r.family} ${r.seed} | ${r.what} | late ${r.late} wide ${e.wide ?? 1.24} tall ${e.tall ?? 0.7} range ${e.range} ${e.jerky ? 'jerky' : ''}${e.near ? ' slow' : ''} thought ${r.thought} | ${r.lava ? 'LAVA' : 'fall ' + r.fall.toFixed(0)} v ${s.speed.toFixed(2)} [${s.keys}] pitch ${s.pitch.toFixed(0)} at a ${s.move}, known ${s.known}${s.guessed ? ' GUESSED' : ''} | in its picture ${s.own} ticks, 70 degrees ${s.usual}, any way ${s.any} (from ${s.any_first}) | other: ${o ? o.fall > 3.01 || o.lava ? 'too' : 'no' : '?'}`); }
