// films a walk over hills with 3, 2 and 1 pictures a tick, and none: what each costs the game. SECONDS, PER="3,2,1,0"
import { execSync } from 'node:child_process'; import { readFileSync, rmSync, statSync } from 'node:fs'; import path from 'node:path';
import { driver, endGame, newWorld, pace, removeWorld, startGame } from '../tests/client/lib/game.js';
import { killAll, sleep } from '../tests/client/lib/checks.js'; import { startRelay } from '../tests/client/lib/relay.js';
let x = 400; const seconds = +(process.env.SECONDS ?? 12); const out = path.resolve('client-mod/run/films');
startRelay(); await startGame(); await newWorld('7');
await driver('server', { command: 'time set 6000' }); await driver('server', { command: 'gamemode creative @a' });
const sh = (c) => { try { return execSync(c, { encoding: 'utf8' }).trim(); } catch (e) { return 'ERR ' + e.message.slice(0, 200); } };
for (const per of (process.env.PER ?? '0,3,2,1').split(',').map(Number)) {
    await driver('server', { command: 'execute as @p at @s run spreadplayers 0 0 0 4 false @s' }); await sleep(4000);
    const folder = path.join(out, 'per' + per);
    await driver('tape', { folder, ...(per ? { film: { width: 960, height: 540, per_tick: per } } : {}) });
    await sleep(1500); await pace();
    await driver('key', { key: 87, action: 1, mods: 0 });
    const card = [];
    for (let t = 0; t < seconds * 10; t++) { await driver('move', { x: x += 12, y: 300 }); await sleep(100); if (t % 40 === 20) card.push(sh('nvidia-smi --query-gpu=memory.used,utilization.gpu --format=csv,noheader')); }
    const paced = await pace(); await driver('key', { key: 87, action: 0, mods: 0 }).catch(() => {});
    const t = Date.now(); const told = await driver('tape', { stop: true });
    console.log(`== ${per} a tick:`, JSON.stringify({ ...told, id: undefined }), `closed in ${Date.now() - t} ms`, card.join(' | ')); console.log('  ', paced);
    if (per) console.log('  ', sh(`ffprobe -v error -count_packets -show_entries stream=nb_read_packets,width,height,avg_frame_rate,codec_name -of csv=p=0 ${folder}/film.mkv`), (statSync(folder + '/film.mkv').size / 1e6 / (told.rows / 1200)).toFixed(1), 'MB a minute; rows', readFileSync(folder + '/ticks.jsonl', 'utf8').trim().split('\n').length);
}
console.log(sh('nvidia-smi | grep java')); console.log(sh('ls client-mod/run/films/per3')); endGame(); killAll(); await sleep(300); removeWorld(); process.exit(0);
