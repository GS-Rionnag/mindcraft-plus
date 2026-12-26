import process from 'node:process';
import { Notebook } from '../../../src/body/remember/notebook.js';

// Writes notes until it is killed, and says each number that is on disk. Usage: node writes_notes.js folder last

const [folder, last] = process.argv.slice(2);
const notes = new Notebook(folder, () => ({ name: 'barrel' }));
notes.enter('single:New World#1700000000000', 'overworld');

async function write() {
    for (let i = 2; i <= 40; i++) notes.noteChest({ name: 'barrel', block: [i, 64, 1] }, { dirt: 64, cobblestone: 640 }, false);
    for (let n = Number(last) + 1; ; n++) {
        notes.noteChest({ name: 'barrel', block: [1, 64, 1] }, { coal: n }, false);
        notes.forbid([5, 64, 5], `not my barrel ${n}`);
        await notes.saved();
        process.stdout.write(`${n}\n`);
    }
}

write().catch(error => {
    console.error(error);
    process.exit(1);
});
