// Writes down which code of the bot gave each order to its hands, so that a recording can tell who let go of a key, and each step of an
// answer with several when it begins. Loaded before the bot, whose code stays as it is: NODE_OPTIONS="--import file:///.../who_asked.js" and MINDCRAFT_ORDERS=<file> for the lines.

import { appendFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const HANDS = new Set(['hold', 'aim', 'select', 'click', 'open_screen', 'close_screen', 'release', 'take']);
const PASSES_ON = /client_(link|body)\.js$/; // every order comes through these
const CALLERS = 4;

/** The code of src/body that led here, the nearest first. */
export function callers(stack) {
    return stack.split('\n').flatMap(line => {
        const [, name, file, at] = line.match(/^\s*at (?:async )?(?:(.+?) \()?(?:file:\/\/)?(.*?):(\d+):\d+\)?$/) ?? [];
        const [, inside] = file?.replaceAll('\\', '/').match(/\/src\/body\/(.+)$/) ?? [];
        return !inside || PASSES_ON.test(inside) ? [] : [{ name: name ?? 'top level', file: inside, line: Number(at) }];
    }).slice(0, CALLERS);
}

function orderText(op, { keys, on, x, y, z, yaw, pitch, slot }) {
    const number = (value) => Math.round(value * 100) / 100;
    switch (op) {
        case 'hold': return `${on === false ? 'asks to let go of' : 'asks to hold'} ${[keys ?? []].flat().join('+') || 'no key'}`;
        case 'aim': return yaw === undefined ? `aims at ${[x, y, z].map(number).join(' ')}` : `aims ${number(yaw)}° and ${number(pitch)}°`;
        case 'select': return `selects slot ${slot}`;
        case 'click': return `clicks slot ${slot}`;
        default: return op.replace('_', ' ');
    }
}

/** @param {Object} ClientLink - the class whose orders are written down. @param {(line: string) => void} write */
export function watch(ClientLink, write) {
    const { ask } = ClientLink.prototype;
    ClientLink.prototype.ask = function(op, params = {}) {
        if (HANDS.has(op)) {
            // the usual ten lines end inside the skill's own helpers
            const deep = Error.stackTraceLimit;
            Error.stackTraceLimit = 30;
            const { stack } = new Error();
            Error.stackTraceLimit = deep;
            write(`${JSON.stringify({ kind: 'order', wall: Date.now(), text: orderText(op, params), data: { op, by: callers(stack) } })}\n`);
        }
        return ask.call(this, op, params);
    };
}

/** @param {Object} StepList - the class that does the steps of an answer. @param {(line: string) => void} write */
export function watchSteps(StepList, write) {
    const { begin } = StepList.prototype;
    StepList.prototype.begin = function(step) {
        // what is wrong with one that cannot be read the bot tells the model
        if (!step.error) write(`${JSON.stringify({ kind: 'step', wall: Date.now(), data: { name: step.commandName.replace(/^!/, ''), params: step.params } })}\n`);
        return begin.call(this, step);
    };
}

const { MINDCRAFT_ORDERS: file } = process.env;
const [link, steps] = ['client_link', 'steps'].map(name => path.resolve(`src/body/${name}.js`));
// other node processes get the same surroundings, and have no hands
if (file && /init_agent/.test(process.argv[1] ?? '') && existsSync(link)) {
    const write = (line) => appendFileSync(file, line);
    const failed = (error) => console.error('who_asked:', error.message);
    import(pathToFileURL(link)).then(({ ClientLink }) => watch(ClientLink, write)).catch(failed);
    if (existsSync(steps)) import(pathToFileURL(steps)).then(({ StepList }) => watchSteps(StepList, write)).catch(failed);
}
