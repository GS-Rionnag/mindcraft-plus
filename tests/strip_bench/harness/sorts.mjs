import { readFileSync } from 'node:fs';
const rows = process.argv.slice(2).flatMap(f => readFileSync(f, 'utf8').trim().split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l))).filter(r => r.sight && (r.fall > 3.01 || r.lava));
for (const v of ['main', 'new', 'cure', 'cure1']) {
    const l = rows.filter(r => r.v === v); if (!l.length) continue;
    const c = (f) => l.filter(f).length, s = (r) => r.sight;
    console.log(v, 'events', l.length, '| taken for ground', c(r => (s(r).guessed || s(r).guessed_near)), '| not', c(r => !(s(r).guessed || s(r).guessed_near)), 'of these at a jump', c(r => !(s(r).guessed || s(r).guessed_near) && s(r).move === 'jump'));
    const g = l.filter(r => (s(r).guessed || s(r).guessed_near)), gc = (f) => g.filter(f).length;
    console.log('   of those taken for ground: in memory as a hole 3 states or more before it left the edge', gc(r => s(r).known !== null && s(r).known <= -3), ', 10 or more', gc(r => s(r).known !== null && s(r).known <= -10), ', never before', gc(r => s(r).known === null || s(r).known > 0));
    console.log('   in the bot\'s own picture for 5 states or more', gc(r => s(r).own >= 5), ', with 70 degrees', gc(r => s(r).usual >= 5), ', to be seen by who looks down, 5 or more', gc(r => s(r).any >= 5));
    const m = {}; for (const r of g) m[s(r).move] = (m[s(r).move] ?? 0) + 1; console.log('   the way still led over a hole it had seen', gc(r => s(r).stale)); console.log('   at', JSON.stringify(m));
}
