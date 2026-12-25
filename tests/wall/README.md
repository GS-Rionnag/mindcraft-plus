# The page with every running test

```
npm run wall          then open http://127.0.0.1:8600
```

For whoever watches the client tests rather than reads their output. It shows each test that runs, who waits, what ended and why,
and one test big, with the keys the bot holds, its messages, the checks so far and the last minutes to go back to. It follows the
system's dark or light theme. It is for testing only: nothing of it is in the mod or the bot, and it cannot act in a game.

**What looks wrong.** "This looks wrong" keeps the moment on the screen, and "Send" mails it, with what was written, to the Home chat
of the bot mindcraft+, which passes it on. The answer shows under "What you said". Each moment is a folder in
`%LOCALAPPDATA%\mindcraft-plus-tests\feedback`, with the picture, up to five from the seconds before, and what was known of the test.
They stay until someone deletes them. Orca takes mail only from one of its own terminals, so the page uses the terminal it was started
in, or makes one named "Test wall (mail)". Close that one only if you no longer wait for an answer.

## What a test has to do

Nothing: the library in `tests/client/lib` tells sections, checks, tasks and reports by itself. To say more, use `lib/wall.js`:

| | |
| --- | --- |
| `about('The bot digs a stair down')` | The whole test in one plain sentence. In a topic: `export const about` |
| `part({ n: 3, of: 8, name, about })` | The part that begins. `run.js`, courses, terrain and screens do it |
| `part({ ..., attempt: { name, by, score, best } })` | One of several ways to do the same thing, and how it stands against the best |
| `doing('The owner presses a key')` | What happens at this moment, when a section says too little |
| `watchRunner(runner)` | For a test with a `TaskRunner` of its own: tells its tasks and reports |

Write for someone who does not read code: no file names, no numbers without a unit. `TEST_WALL=0` lets a test give no pictures.

A run started through the queue gives its reason with `--why "<one sentence>"`; without it the page shows the title of the task the
agent works on.

## How it works

- The queue (`client-slot.mjs`, here in the version that writes runs down) leaves a record and the output of each run in
  `%TEMP%\mindcraft-plus-tests\runs` (`MINDCRAFT_TESTS_DIR`), and `lib/wall.js` a file for each test in `tests` beside it. Old ones are
  deleted by the next run.
- `source.mjs` reads both, and the queue's tickets and slots. It also asks a running test for its picture and state, on a port of
  127.0.0.1 that only answers to the token in the test's file.
- `server.js` asks only for what a page has on the screen: a tile once a second, the open test up to 12 times. With no page open it
  does nothing. Pictures to go back to are in memory only, 30 MB a test and 240 MB in all, and gone when it ends.
- **Pictures** come from the op `view` of the test mod, or, where the mod has none, from its screenshots, at most two a second.
- **Branches without `lib/wall.js`** show the last screenshot they made, with its age. Part, checks and reason are read from their
  output, if they ran through a queue that writes it down. Otherwise the page knows who runs, the command and for how long.
- **The other machine**, `ssh nzxt`: the page copies `source.mjs` to `~/mindcraft-tests/wall` and talks to it through the input and
  output of ssh. Nothing listens there for it, and it ends with the page. `TEST_WALL_FAR` names other machines, or none if empty. ssh
  carries no environment over, so what starts a test there sets `TEST_RUN_BY` (the agent's Orca session), `TEST_RUN_FOR` (its workspace)
  and `TEST_RUN_WHY`.

`node tests/wall/pretend.js 24` shows a page full of made-up tests on port 8601. `node tests/wall/measure.js`, through the queue, tells
whether looking slows a test.
