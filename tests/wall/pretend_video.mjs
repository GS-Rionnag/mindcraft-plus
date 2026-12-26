// A made-up test that gives a video, to try the line and the page without a game: numbered pictures at 1280x720.
//
// Usage: node tests/wall/pretend_video.mjs [seconds, 60]          needs ffmpeg. Through tests/remote it runs on the other machine.
//
// It answers as tests/client/lib/wall.js does. The number of each picture stands in its top row in 16 fields, white for 1, so that
// a page can tell which it shows.

import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { createCanvas } from 'canvas';
import { saying } from './source.mjs';

const ON_THE_WAY_MS = 1500;
const began = Date.now();
const token = randomBytes(16).toString('hex');
let video = null;

const state = () => ({ task: { name: 'goTo', params: { target: { block_type: 'gold_block' } } }, waits_for: null, messages: [], status: { x: Math.round((Date.now() - began) / 100) / 10, y: 64, z: 0, bot: true, screen: null,
    down: Math.floor(Date.now() / 1000) % 2 ? ['key.forward'] : ['key.forward', 'key.jump'], health: 20, food: 18 } });

/** Pictures as YUV: a pattern that moves, once for each step of it. */
function pattern(width, height) {
    const steps = 60, all = [];
    for (let step = 0; step < steps; step++) {
        const picture = Buffer.alloc(width * height * 3 / 2, 128);
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x += 8) picture.fill(60 + (((x + step * width / steps) >> 5) + (y >> 5)) % 5 * 30, y * width + x, y * width + x + 8);
        all.push(picture);
    }
    return all;
}

function startVideo(res, { width, height, fps }) {
    const pictures = pattern(width, height);
    const encoder = spawn('ffmpeg', ['-v', 'error', '-probesize', '32', '-analyzeduration', '0', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-s', `${width}x${height}`, '-r', String(fps), '-i', 'pipe:0',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-bf', '0', '-g', String(fps), '-b:v', '8M', '-maxrate', '8M', '-bufsize', '2M', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
        '-x264-params', 'aud=1:repeat-headers=1', '-threads', '2', '-flush_packets', '1', '-f', 'h264', 'pipe:1'], { stdio: ['pipe', 'pipe', 'inherit'] });
    const mine = { got: 0, heard: Date.now(), left_out: 0 };
    const sent = []; // [{n, at}] on their way
    const drawn = []; // the times of the pictures in the encoder
    let n = 0, count = 0, told = 0, rest = Buffer.alloc(0);
    const send = (body) => {
        const at = drawn.shift();
        const about = { n: ++n, key: [5, 7].some(type => body.subarray(0, 64).includes(Buffer.from([0, 0, 1, 0x60 | type]))), at, age: Date.now() - at, width, height, ...Date.now() - told > 100 && { state: state() } };
        if (about.state) told = Date.now();
        const text = Buffer.from(JSON.stringify(about));
        const sizes = Buffer.alloc(8);
        sizes.writeUInt32BE(4 + text.length + body.length);
        sizes.writeUInt32BE(text.length, 4);
        res.write(Buffer.concat([sizes, text, body]));
        sent.push({ n, at: Date.now() });
    };
    // each picture begins with a delimiter, and is whole when the next one comes
    const border = Buffer.from([0, 0, 0, 1, 9]);
    encoder.stdout.on('data', part => {
        rest = Buffer.concat([rest, part]);
        for (let next = rest.indexOf(border, 5); next > 0; next = rest.indexOf(border, 5)) {
            send(rest.subarray(0, next));
            rest = rest.subarray(next);
        }
    });
    encoder.stdin.on('error', () => {});
    let due = Date.now();
    const timer = setInterval(() => {
        if (Date.now() - mine.heard > 3000) return mine.stop('Nobody looks');
        for (; due <= Date.now(); due += 1000 / fps) {
            count++;
            while (sent.length && sent[0].n <= mine.got) sent.shift();
            if (Date.now() - due > 100 || sent.length && Date.now() - sent[0].at > ON_THE_WAY_MS || encoder.stdin.writableLength > width * height * 5) {
                mine.left_out++;
                continue;
            }
            const picture = Buffer.from(pictures[count % pictures.length]);
            for (let y = 0; y < 48; y++) for (let bit = 0; bit < 16; bit++) picture.fill(count >> bit & 1 ? 235 : 16, y * width + bit * width / 16, y * width + (bit + 1) * width / 16);
            drawn.push(Date.now());
            encoder.stdin.write(picture);
        }
    }, 2);
    mine.stop = (why) => {
        clearInterval(timer);
        encoder.kill();
        res.end(saying({ end: why, again: why !== 'Somebody else opened it' }));
        console.log(`video: ${n} pictures sent, ${mine.left_out} left out. ${why}`);
        if (video === mine) video = null;
    };
    res.on('close', () => { if (video === mine) mine.stop('The page closed it'); });
    return mine;
}

const server = http.createServer((req, res) => {
    if (req.headers.authorization !== token) return res.writeHead(403).end();
    const url = new URL(req.url, 'http://127.0.0.1');
    const number = (name) => Number(url.searchParams.get(name));
    if (url.pathname === '/now') return res.end(JSON.stringify(state()));
    if (url.pathname === '/video') {
        video?.stop('Somebody else opened it');
        res.writeHead(200, { 'content-type': 'application/octet-stream' });
        video = startVideo(res, { width: number('width'), height: number('height'), fps: number('fps') });
        return;
    }
    if (url.pathname === '/video/got' && video) Object.assign(video, { got: number('n'), heard: Date.now() });
    if (url.pathname !== '/picture') return res.writeHead(204).end();
    const canvas = createCanvas(number('width'), Math.round(number('width') * 9 / 16)), draw = canvas.getContext('2d');
    draw.fillStyle = '#486';
    draw.fillRect(0, 0, canvas.width, canvas.height);
    draw.fillStyle = '#fff';
    draw.font = `${canvas.width / 8}px sans-serif`;
    draw.fillText(((Date.now() - began) / 1000).toFixed(1), canvas.width / 3, canvas.height / 2);
    res.writeHead(200, { 'content-type': 'image/jpeg', 'x-n': String(Date.now()) }).end(canvas.toBuffer('image/jpeg'));
});
server.listen(0, '127.0.0.1', () => {
    const dir = path.join(process.env.MINDCRAFT_TESTS_DIR || path.join(tmpdir(), 'mindcraft-plus-tests'), 'tests');
    const file = path.join(dir, `${began}-${process.pid}.json`);
    mkdirSync(dir, { recursive: true });
    const told = { pid: process.pid, run: process.env.CLIENT_TEST_RUN ?? null, sent_by: process.env.TEST_RUN_ID || null, slot: process.env.CLIENT_TEST_SLOT ?? null, root: process.cwd(), args: process.argv.slice(1), by: process.env.TEST_RUN_BY || null,
        for: process.env.TEST_RUN_FOR || null, why: 'Trying the video of an opened test', began, ended: null, code: null, port: server.address().port, token, about: 'Numbered pictures, to try the video of an opened test', tool: true, part: null, section: null, doing: null, passed: 0, failed: 0, checks: [], video: true };
    writeFileSync(file, JSON.stringify(told));
    // as a real one does
    process.on('exit', () => writeFileSync(file, JSON.stringify({ ...told, ended: Date.now(), code: 0, port: null })));
    setTimeout(() => process.exit(0), 1000 * Number(process.argv[2] ?? 60));
});
