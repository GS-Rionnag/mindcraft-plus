// Who is this: an invite makes a passkey on the guest's device, a passkey signs in, and a cookie remembers it. The rest of the program
// only asks who(). No password, no address: what is kept here lets nobody sign in who gets hold of it.

import { Buffer } from 'node:buffer';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import { Told } from './box.js';

const DAY = 24 * 3600 * 1000;
const STAYS_MS = 30 * DAY;
const ANSWER_MS = 5 * 60000; // for the finger or face
const SEEN_MS = 30000;
const MOST_KEYS = 10, MOST_SESSIONS = 10;
const COOKIE = '__Secure-guest';

export const hashOf = (text) => createHash('sha256').update(text).digest('hex');
const GONE = 'This invite is used up or too old. Ask for a new link.';
const PAUSED = 'Writing is paused for you at the moment.';

export class SignIn {
    /** @param {Box} box */
    constructor(box, clock = Date.now) {
        this.box = box;
        this.clock = clock;
        this.secret = randomBytes(32);
        this.used = new Map(); // challenge: when it ends
    }

    // ---- what is asked of a device: made so that nothing has to be remembered for those who only begin ----

    _challenge(what) {
        const body = Buffer.concat([Buffer.alloc(6), randomBytes(16)]);
        body.writeUIntBE(this.clock() + ANSWER_MS, 0, 6);
        return Buffer.concat([body, this._sign(what, body)]).toString('base64url');
    }

    _sign(what, body) { return createHmac('sha256', this.secret).update(`${what}\n`).update(body).digest().subarray(0, 16); }

    /** Whether we asked for this, for the same thing, not long ago, and it was not answered yet. */
    _asked(what, challenge) {
        const all = Buffer.from(String(challenge), 'base64url');
        if (all.length !== 38 || this.used.has(challenge)) return false;
        const body = all.subarray(0, 22);
        return timingSafeEqual(all.subarray(22), this._sign(what, body)) && body.readUIntBE(0, 6) > this.clock();
    }

    _answered(challenge) {
        for (const [old, ends] of this.used) if (ends < this.clock()) this.used.delete(old);
        this.used.set(challenge, this.clock() + ANSWER_MS);
    }

    // ---- an invite ----

    /** Whose invite this is. Throws when it is none. */
    invited(token) {
        const hash = typeof token === 'string' && /^[\w-]{22}$/.test(token) ? hashOf(token) : null;
        const guest = hash && this.box.out.guests.find(({ invite }) => invite?.hash === hash);
        if (!guest || guest.invite.ends < this.clock() || this.box.person(guest.id)?.used.includes(hash)) throw new Told(GONE);
        if (guest.paused) throw new Told(PAUSED);
        return { guest, hash };
    }

    join(token, { rp }) {
        const { guest, hash } = this.invited(token);
        return generateRegistrationOptions({
            rpName: 'Minecraft bot, guests', rpID: rp, userName: guest.name, userDisplayName: guest.name, userID: Buffer.from(guest.id), attestationType: 'none', challenge: Buffer.from(this._challenge(`join ${hash}`), 'base64url'),
            authenticatorSelection: { residentKey: 'required', userVerification: 'required' }, excludeCredentials: this._keys(guest).map(({ id, transports }) => ({ id, transports })),
        });
    }

    async joined(token, answer, { rp, origin }) {
        const { hash } = this.invited(token);
        let challenge = null;
        const { verified, registrationInfo } = await verifyRegistrationResponse({ response: answer, expectedChallenge: text => { challenge = text; return this._asked(`join ${hash}`, text); }, expectedOrigin: origin, expectedRPID: rp, requireUserVerification: true });
        if (!verified) throw new Error('not verified');
        // again, since another one may have been quicker, or the owner may have taken it back meanwhile
        const { guest } = this.invited(token);
        const { id, publicKey, counter, transports } = registrationInfo.credential;
        if (this._find(id)) throw new Told('This passkey is known already. Use "Sign in".');
        this._answered(challenge);
        const key = { id, key: Buffer.from(publicKey).toString('base64url'), counter, transports: (transports ?? []).filter(text => /^[a-z-]{1,20}$/.test(text)).slice(0, 8), made: this.clock() };
        const known = this.box.person(guest.id);
        return this._begin(guest, { keys: [...known?.keys ?? [], key].slice(-MOST_KEYS), used: [...known?.used ?? [], hash].slice(-50) });
    }

    // ---- signing in with a passkey ----

    /** The passkeys that count. The owner can throw out all that were made before a moment. */
    _keys(guest) { return (this.box.person(guest.id)?.keys ?? []).filter(({ made }) => made > (guest.keys_from ?? 0)); }

    _find(id) {
        for (const guest of this.box.out.guests) {
            const key = this._keys(guest).find(one => one.id === id);
            if (key) return { guest, key };
        }
        return null;
    }

    enter({ rp }) { return generateAuthenticationOptions({ rpID: rp, userVerification: 'required', allowCredentials: [], challenge: Buffer.from(this._challenge('enter'), 'base64url') }); }

    async entered(answer, { rp, origin }) {
        const found = this._find(answer?.id);
        if (!found) throw new Told('This passkey is not known here. Ask for a new link.');
        const { guest, key } = found;
        let challenge = null;
        const { verified, authenticationInfo } = await verifyAuthenticationResponse({ response: answer, expectedChallenge: text => { challenge = text; return this._asked('enter', text); }, expectedOrigin: origin, expectedRPID: rp, requireUserVerification: true,
            credential: { id: key.id, publicKey: new Uint8Array(Buffer.from(key.key, 'base64url')), counter: key.counter, transports: key.transports } });
        if (!verified || !this._asked('enter', challenge) || this._find(key.id)?.key !== key) throw new Error('not verified');
        if (guest.paused) throw new Told(PAUSED);
        this._answered(challenge);
        const { keys } = this.box.person(guest.id);
        return this._begin(guest, { keys: keys.map(one => one === key ? { ...key, counter: authenticationInfo.newCounter } : one) });
    }

    // ---- who is signed in ----

    /** Remembers the device, and gives the cookie for it. */
    _begin(guest, change = {}) {
        const token = randomBytes(32).toString('base64url'), now = this.clock();
        const sessions = (this.box.person(guest.id)?.sessions ?? []).filter(({ made }) => now - made < STAYS_MS);
        this.box.know(guest.id, { ...change, sessions: [...sessions, { hash: hashOf(token), made: now }].slice(-MOST_SESSIONS), seen: now });
        return `${COOKIE}=${token}; Max-Age=${STAYS_MS / 1000}; Path=/guest/; Secure; HttpOnly; SameSite=Strict`;
    }

    _session(headers) {
        const token = String(headers.cookie ?? '').match(/(?:^|;\s*)__Secure-guest=([\w-]{43})(?:;|$)/)?.[1];
        if (!token) return null;
        const hash = hashOf(token);
        for (const guest of this.box.out?.guests ?? []) {
            const session = this.box.person(guest.id)?.sessions.find(one => one.hash === hash);
            if (session && this.clock() - session.made < STAYS_MS && session.made > (guest.keys_from ?? 0)) return { guest, session };
        }
        return null;
    }

    /** The guest who asks: {id, name, paused}, or null. */
    who(headers) {
        const found = this._session(headers);
        if (!found) return null;
        const { id, name, paused } = found.guest;
        if (this.clock() - (this.box.person(id).seen ?? 0) > SEEN_MS) this.box.know(id, { seen: this.clock() });
        return { id, name, paused: !!paused };
    }

    leave(headers) {
        const found = this._session(headers);
        if (found) this.box.know(found.guest.id, { sessions: this.box.person(found.guest.id).sessions.filter(session => session !== found.session) });
        return `${COOKIE}=; Max-Age=0; Path=/guest/; Secure; HttpOnly; SameSite=Strict`;
    }
}
