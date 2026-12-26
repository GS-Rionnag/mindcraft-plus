// Takes the ways out from this program, so that somebody who gets it to do something else cannot reach the owner's page, Orca or
// anything on the internet from it. Node can forbid files and programs (guestFlags in public_start.js), but not the network before
// version 25. It answers who asks, and that is all. This holds against foreign JavaScript, not against a fault in node itself.

import dgram from 'node:dgram';
import dns from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import process from 'node:process';

const no = () => { throw new Error('This program calls nobody.'); };

/** @param {net.Server} server - that listens already: what it is made of is the only way to the functions below node's own. */
export function lock(server) {
    // a socket of node's calls out through these, also those of http, tls and fetch
    const inner = Object.getPrototypeOf(server._handle);
    for (const name of ['connect', 'connect6', 'bind', 'bind6', 'open']) if (name in inner) Object.defineProperty(inner, name, { value: no });
    for (const name of ['connect', 'createConnection']) net[name] = no;
    Object.defineProperty(net.Socket.prototype, 'connect', { value: no });
    Object.defineProperty(net.Server.prototype, 'listen', { value: no });
    for (const name of ['send', 'bind', 'connect']) Object.defineProperty(dgram.Socket.prototype, name, { value: no });
    dgram.createSocket = dgram.Socket = no;
    for (const [name, value] of Object.entries(dns)) if (typeof value === 'function') dns[name] = no;
    for (const [name, value] of Object.entries(dns.promises)) if (typeof value === 'function') dns.promises[name] = no;
    for (const name of ['binding', '_linkedBinding', 'dlopen', 'kill', '_kill', '_debugProcess']) Object.defineProperty(process, name, { value: no });
    syncBuiltinESMExports();
}
