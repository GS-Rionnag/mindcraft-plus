// Both programs behind one address, as the tunnel puts them: /guest/ is the guests', all else is for everyone. Only to try it here.
//
// Usage: node tests/wall/guests/router.js [port, 8620]     then open http://localhost:8620/guest/   (localhost: passkeys do not take 127.0.0.1)
//        The programs have to be started with TEST_PUBLIC_HOSTS=localhost:8620

import http from 'node:http';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export function route(port, { guests, everyone }) {
    const server = http.createServer((req, res) => {
        const to = http.request({ host: '127.0.0.1', port: req.url.startsWith('/guest/') ? guests : everyone, path: req.url, method: req.method, headers: req.headers }, answer => {
            res.writeHead(answer.statusCode, answer.headers);
            answer.pipe(res);
        });
        to.on('error', () => res.destroy());
        res.on('close', () => to.destroy());
        req.pipe(to);
    });
    return new Promise((resolve, reject) => { server.once('error', reject).listen(port, '127.0.0.1', () => resolve(server)); });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) route(Number(process.argv[2] ?? 8620), { guests: Number(process.env.TEST_GUEST_PORT ?? 8611), everyone: Number(process.env.TEST_PUBLIC_PORT ?? 8610) }).catch(error => { console.error(error.message); process.exitCode = 1; });
