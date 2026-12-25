import { check, section, sleep, until } from '../lib/checks.js';
import { agent, ask, walkTo } from '../lib/agent.js';
import { KEY, bot, home, status, tap, type, walking } from '../lib/game.js';
import { relay } from '../lib/relay.js';

export const about = 'The bot keeps working on a goal, stops when the owner takes over, and goes on when told to';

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
    await until('the goal to be prompted again', () => prompts() > before);
    ask('!endGoal');
    await bot(false);

    section('ending a goal');
    await home();
    ask('!goal("stand at the gold")');
    await until('walking', walking);
    await tap(KEY.W);
    await type('/bot resume');
    await until('walking', walking);
    ask('!endGoal'); // while the walk that was cut off is done again, before the goal goes on
    await bot(false);
    await sleep(5000);
    check('!endGoal during the resumed walk ends the goal', !(await status()).bot);
    relay.said.length = 0;
    await type('/bot resume');
    await until('an answer', () => relay.said.some(text => text.includes('nothing to resume')));
    check('and /bot resume does not bring it back', !(await status()).bot);
    ask('!goal("stand at the gold")');
    check('a new goal starts', !!await until('walking', walking));
    ask('!endGoal');
    await bot(false);
}
