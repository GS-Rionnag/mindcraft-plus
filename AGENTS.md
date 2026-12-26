# mindcraft-plus

Minecraft bots driven by LLMs, built on mineflayer. An independent fork of mindcraft-bots/mindcraft.

- How the code fits together: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Read it before changing `src/`.
- Branches, upstream sync, and what differs from upstream: [docs/FORK.md](docs/FORK.md).

## Setup

Use Node 22, the Dockerfile's version. Node 24 also works, but without the camera (vision and the bot view in the web
page): `gl` has no prebuilt binary for it, so npm skips it as an optional dependency unless it can compile it.

```bash
npm install     # also applies patches/ through patch-package
```

`npm install` fails if a patch does not apply, or if a patched package is not the version in its patch's file name.
Patched packages are therefore pinned to exact versions in `package.json`, under `overrides` if we do not depend on them
directly. To update one, change the pin and remake its patch in the same commit. There is no lockfile, so the other
packages still move within their ranges.

On the machine NZXT, do not run `npm install` or tests directly: `node tests/remote/agent.mjs` makes a workspace ready, and
`node tests/remote/agent.mjs -- <command>` runs things. Read
[Working on that machine itself](tests/remote/README.md#working-on-that-machine-itself) first.

Running bots needs a Minecraft server and, for real models, API keys in `keys.json` (copy `keys.example.json`):
`node main.js`. Do not start bots or call LLM APIs unless the task asks for it.

## Checks

| Command | Needs |
| --- | --- |
| `npx eslint .` | nothing. There is no `lint` script |
| `npm test` | nothing |
| `npm run test:agent` | a live world with cheats on |
| `gradlew build` in `client-mod/` | nothing: it downloads Minecraft and Java 25 the first time |
| `npm run test:client` | nothing: the game has no window and draws nothing. `CLIENT_TEST_WINDOW=1` gives it one, which needs a desktop, and clicking it can fail the test. What differs: [tests/client/README.md](tests/client/README.md) |
| `npm run test:client -- walk owner` | the same for only these topics, each a file in `tests/client/topics/`. `-- --list` names them |
| `node tests/client/terrain.js 5` | the same. Five walks of 100 blocks over natural terrain. With `SEE_ALL=1` in see-all. `TRAVEL_REPEAT=5 npm run test:client -- travel` repeats the obstacle courses |
| `node tests/client/underground.js 5` | the same. Digs down and gets back up in natural ground, at five places |
| `node tests/client/digging.js` | the same. Measures the ticks from a break to the next crack, for a stair, a tunnel, a trunk and a vein. `--film name` also films it |
| `node tests/client/courses/run.js` | the same. Scores the bot on practice courses: `tests/client/courses/README.md` |
| `node tests/client/go_to/run.js` | the same. Walks the same routes in several ways and compares them: `tests/client/go_to/README.md` |
| `npm run test:client -- real_focus` | `CLIENT_TEST_WINDOW=1` and a desktop nobody uses: it takes the computer's focus |
| `node tests/remote/remote.mjs -- npm test` | the ssh alias `nzxt`. Runs any of these on a second machine: [tests/remote/README.md](tests/remote/README.md) |
| `node tests/client/video.js` | nzxt. Whether a game can be watched as a smooth video, and what that costs it |
| `npm run wall` | nothing. Opens no window: http://127.0.0.1:8600/live shows every running test, `/film` there plays films of the bot, and `/asked` says what the owner asked for. `tests/wall/README.md` |
| `npm run wall:public` | nothing. http://127.0.0.1:8610 shows the same to everyone, to look at only. Read "The public page" in `tests/wall/README.md` before changing `tests/wall/public*` |
| `npm run challenge` | a Paper server with RCON |

There is no CI, so run lint and unit tests yourself and put the results in the PR.

Baseline on 2026-12-24 (Node 22.24.0, Windows 11), so you can tell new failures from old ones:

- `npm test`: 89 of 89 pass, and 174 more since for `src/body/`.
- `npx eslint .`: fails with 232 errors in 122 files checked. 32 are parse errors, because `eslint.config.js` sets
  ES2021 while the code uses static class fields and top-level `await`; files with one are not linted any further. 76
  are `no-undef`, nearly all Node globals such as `process`, because the config only declares browser globals. The rest
  are mostly `semi`, `no-floating-promise` and `require-await`. Do not add to them.

## Layout

- `main.js`, `settings.js`: entry point and user settings
- `src/agent/`: the agent; `commands/` is what the model can call, `library/` the skills behind it
- `src/body/`: playing through the owner's own client (`body: "client"`): connection, skills, task runner, agent,
  and the MCP server for outside agents
- `client-mod/`: the Fabric mod in that client. `README.md` there has the owner's instructions
- `src/models/`: LLM providers and the prompter
- `src/mindcraft/`, `src/process/`: MindServer, web page, agent processes
- `src/utils/`: game data, bot creation, tick loop
- `profiles/`: bot profiles; `profiles/defaults/` holds the base prompts and modes
- `patches/`: changes to npm packages
- `tests/`: `unit/`, `agent/` (in-world), `client/` (the mod in a real client; a topic to a file), `remote/` (runs a command on another machine), `wall/` (the pages with films, running tests and what the owner asked for), `challenges/` (benchmarks, with their own `AGENTS.md`, which agents must not edit)
- `memories/`: what bots that play through the client remember for good, ignored by git
- `bots/`, `sessions/`: runtime data, ignored by git except the two templates in `bots/`

## Conventions

- ES modules, 4-space indent, semicolons. Functions are camelCase; local variables and fields are often snake_case.
  Match the file you are in.
- ESLint rejects floating promises, `async` functions without `await`, undefined names and missing semicolons.
- Comments explain why, often with the failure that led to the code. Keep them when editing.
- Long-running skills check `bot.interrupt_code` and stop soon after it is set. An action that has not stopped after
  10 seconds gets the agent process killed.
- A client test says what it is about in one plain sentence, for the owner who watches it: `about` in a topic or course, or
  `about()`, `part()` and `doing()` of `tests/client/lib/wall.js`.
- Skills report with `skills.log(bot, ...)`. The `/** ... **/` block inside an exported skill is shown to the model,
  so write it for the model.
- Per-tick work registers with `onTick` in `src/utils/tick.js`, never with its own `physicsTick` listener, and must be
  cheap. Slower automatic behaviour belongs in a mode.
- Do not store the agent or other outside objects on the mode controller: model-written code can reach it.
- A new setting goes in `settings.js`, and in `src/mindcraft/public/settings_spec.json` to be settable from the web page.
- The mod acts on the game only through `InputOut`. Its build fails when it uses any part of the game that is not in
  `client-mod/input-only-allowed.txt`; read the top of that file before adding to it. Never weaken the check.
- Code in `src/body/` uses the body, never a mineflayer `bot`. Skills run through `TaskRunner`, which must not know the
  agent. What the mod did not see is unknown: never treat it as air.
- A new skill for the body is an entry in `TASKS` (`src/body/skills/index.js`), which makes it a tool for outside agents as
  it stands; the built-in brain needs a command in `client_commands.js`. Report what could not be done with `ctx.fail`.
- What a person's hands and eyes can do, such as how fast the head turns and how long a reaction takes, is said in
  `human_limits.json` for looking around and for the view on the way, and in `src/body/human.js` for the rest, and nowhere else. The owner tunes both.
- Whatever looks for something it does not see uses `src/body/skills/look_around.js`. No skill turns the head step by step.
  To see what is at a place use `glanceAt`; the crosshair goes onto a thing only for `lookAt`, a click or digging.
- Outside agents get no key or mouse tools and no way to switch the vision mode. What they are given from the game goes
  through `gameData`. `src/body/mcp.js` must write nothing to stdout.
- The messages between `src/body/client_link.js` and the mod have a version, `PROTOCOL`, in both. Change them together.
- A new LLM provider is a file in `src/models/` whose class has a static `prefix`. It is found automatically.
- Change an npm package by editing it in `node_modules` and running `npx patch-package <name>`, which writes the patch
  to commit. Without a name it applies the existing patches.
- Never commit `keys.json` or other secrets.

## Branches and PRs

- Branch from `main` and open PRs against `main` of our fork. Never commit to `develop`; it mirrors upstream.
- Always name the repo, since tooling may default to upstream: `gh pr create -R GS-Rionnag/mindcraft-plus --base main`.
- Never push, or open PRs, issues or comments, on `mindcraft-bots/mindcraft`.
- A PR that makes the fork differ from upstream updates "Differences from upstream" in `docs/FORK.md`.
- Commit messages follow the history: `area: what changed`, such as `mindserver: ...`.
- Upstream syncs are merged with a merge commit, never squashed.
