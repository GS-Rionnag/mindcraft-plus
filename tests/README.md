# Tests

Five kinds, from quick to thorough. None needs a language model or an API key.

| what | where | needs | run with |
| --- | --- | --- | --- |
| Unit tests | `unit/` | nothing | `npm test`. A file that takes over 45 minutes is ended as hung, but on Windows only a hanging test is named and nothing ends: the longest takes up to 14 on a busy machine |
| In-world tests | `agent/` | a Minecraft world with cheats | `npm run test:agent` |
| Client test | `client/` | nothing, see below | `npm run test:client` |
| Practice courses | `client/courses/` | nothing | `node tests/client/courses/run.js` |
| Challenges | `challenges/` | a Paper server with RCON | `npm run challenge` |

## Unit tests

Plain functions with no game: command parsing, the reachability walker, and so on. A second.

## In-world tests

Each test checks one small ability and should pass or fail the same way every time: a skill does what it says
(`placeBlock` places a block), a command reaches the agent, a bug that was fixed stays fixed. A bot named
`skill_tester` builds a platform in the air and the tests run on it, then a real agent process with a scripted
mock model runs the agent tests. See the top of `agent/run.js` for options. About five minutes.

Keep these minimal. A test that asks "can the bot get through this situation" is a challenge course, not a test.

## Client test

Plays through a real Minecraft client with the mod from `client-mod/`: a development client with its own folder
(`client-mod/run/dev`), offline, in a new flat world, with the real agent and the mock model. A second mod plays the
owner by calling the window's own input callbacks, so nothing is sent to the operating system. The game has no
window unless `CLIENT_TEST_WINDOW=1` gives it one, in the background: [client/README.md](client/README.md). It takes about four minutes, and leaves screenshots and `agent.log` in that folder.

`run.js` starts the game once and plays the files in `client/topics/`, one after the other. `npm run test:client -- walk
owner` plays only those, and `-- --list` names them all. `real_focus` runs only when named, and with a window: it takes the computer's real
focus for a few seconds. To add a test, add a file there; the top of `run.js` says what it exports. `client/lib/` is what
they share.

`client/screens.js` crafts, wears armour, uses chests and furnaces and is stopped by the owner halfway, at several window sizes
and GUI scales, without an agent: `node tests/client/screens.js [--times 5] [--from 6] [scene ...]`. After each scene the items the
server has must add up. `client/hands.js` does the same kind of thing for digging, eating and placing.

`client/topics/players.js` has a second player in the world, played by mineflayer (`client/lib/friend.js`). The world is opened for it
on loopback alone. `PLAYERS_TIMES=5 PLAYERS_SCENES=walk,give npm run test:client -- players` does two of its scenes five times each.
`client/topics/use.js` does the same for tools and trading, with `USE_TIMES` and `USE_SCENES`.

`client/topics/tags.js` compares the name tags that the mod tells of with a picture of the game, and follows a friend whose tag shows through walls.
`TAGS_SCENES=all TAGS_TIMES=10 TAGS_BEFORE=1 npm run test:client -- tags` does every scene ten times without the tags and with them. The same scenes in
the simulator, in a few minutes: `node tests/unit/tag_numbers.js`.

`client/fights.js` fights zombies, skeletons, spiders and creepers by day and night, one and several, in survival on normal difficulty,
is stopped by the owner halfway, and walks through fire, lava and enemies with the reflexes on: `node tests/client/fights.js [--times 5] [case ...]`, and `--list` names the cases. It says for each how
often the bot won and died. The cases `order_*` go by standing orders for creatures. `tests/unit/fight.test.js` plays the same decisions against simulated creatures in seconds, and `fight_hard.test.js` what went wrong once.
`helpers/sim_fight.js` does what the mod and the game do with an order: keep it so when they change. `meetings.test.js`
has the scenes in which a model's orders decide, and `orders_asked.test.js` how it is asked for them, with scripted answers.

To run test clients from two worktrees at once, give each another `CLIENT_TEST_SLOT` (0, 1, ...), which moves its ports.

## Watching the tests

`npm run wall` serves http://127.0.0.1:8600/live with every client test that runs on this PC and on the second test machine:
a live picture, what it is about, what the bot does, and a way to say what looks wrong. http://127.0.0.1:8600 plays films of the bot frame by frame, for notes to stretches of them, and `/asked` lists what the owner asked for. `npm run wall:public` shows the same to everyone, to look at only. See [wall/README.md](wall/README.md).

## Practice courses

The courses of `challenges/`, and some simple ones, played through the real client and scored the same way, for one version
of the code or several side by side. See [client/courses/README.md](client/courses/README.md).

## Challenges

Suites of courses that agents find hard, and a runner that scores copies of the agent framework on them. The
pathfinder suite measures getting around: how often agents reach the goal, how much they get hurt, how long they
stand stuck, how long they take. The combat suite measures fighting and staying alive. They say how good a
behaviour is, where the tests above only say whether something works, and are how changes to navigation and
combat are developed and compared before they go into the main code. See
[challenges/README.md](challenges/README.md).
