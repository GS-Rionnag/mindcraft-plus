import { check, section, sleep, until } from '../lib/checks.js';
import { agent, ask, walkTo } from '../lib/agent.js';
import { KEY, bot, status, tap, type, walking } from '../lib/game.js';

export const rules = [{ match: 'with the goal', respond: walkTo('gold_block') }];

export async function run() {
    section('a goal');
    ask('!goal("stand at the gold")');
    await until('walking', walking);
    await tap(KEY.W);
    await sleep(5000); // it would prompt itself again after 2 seconds
    check('the owner taking over stops it too', !(await status()).bot);
    await type('/bot resume');
    const prompts = () => agent.child.text.split('Mock model matched /with the goal/').length;
    const before = prompts();
    check('and resume starts it again', !!await until('walking', walking));
    // the goal itself starts only when the walk that was cut off is done, and could not be ended before
    await until('the goal to be prompted again', () => prompts() > before);
    ask('!endGoal');
    await bot(false);
}
