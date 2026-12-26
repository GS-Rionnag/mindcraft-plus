import { until } from './checks.js';
import { driver, status } from './game.js';
import { relay } from './relay.js';

/** Gives a task as an outside agent and waits for its end: {done, text, turned, nodded, seconds, least}. nodded is how much of turned was up and down, least the lowest health. */
export async function task(app, name, params = {}) {
    const from = relay.from_mod.length;
    const began = Date.now();
    const started = app.call(name, params);
    await until('the task to start or end', async () => (await status()).bot, 5).catch(() => {});
    await driver('focus_event', { focused: false }); // or the real mouse passing over the window stops it
    let result = await started;
    while (result.text.includes('STILL RUNNING')) result = await app.call('wait');
    const states = relay.from_mod.slice(from).filter(({ message }) => message.event === 'state').map(({ message }) => message);
    let turned = 0;
    let nodded = 0;
    for (let i = 1; i < states.length; i++) {
        const yaw = ((states[i].yaw - states[i - 1].yaw + 540) % 360 + 360) % 360 - 180;
        turned += Math.hypot(yaw * Math.cos(states[i].pitch * Math.PI / 180), states[i].pitch - states[i - 1].pitch);
        nodded += Math.abs(states[i].pitch - states[i - 1].pitch);
    }
    return { done: result.text.includes('is DONE'), text: result.text.replaceAll('\n', ' '), turned: Math.round(turned), nodded: Math.round(nodded),
        seconds: Math.round((Date.now() - began) / 1000), least: Math.min(...states.map(({ health }) => health)) };
}
