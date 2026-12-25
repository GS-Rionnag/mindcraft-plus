# mindcraft-plus

Minecraft bots driven by LLMs, built on mineflayer. An independent fork of mindcraft-bots/mindcraft.

- How the code fits together: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Read it before changing `src/`.
- Branches, upstream sync, and what differs from upstream: [docs/FORK.md](docs/FORK.md).

## Setup

Use Node 22 (the Dockerfile's version) or 20. On Node 24, `npm install` has to compile `gl`, which has no prebuilt
binary for it, and fails without a C++ toolchain.

```bash
npm install     # also applies patches/ through patch-package
```

`package-lock.json` is git-ignored, so installs are not pinned and dependencies move within the ranges in
`package.json`. **`npm install` exits 0 even when a patch fails**, so look for `**ERROR** Failed to apply patch` in its
output. As of 2026-12-24 this happens on every fresh install: it brings mineflayer 4.39.1, and the patch is for 4.39.0.
Until that is fixed, follow it with:

```bash
npm install --no-save mineflayer@4.39.0
npx patch-package     # every package should show a check mark
```

Running bots needs a Minecraft server and, for real models, API keys in `keys.json` (copy `keys.example.json`):
`node main.js`. Do not start bots or call LLM APIs unless the task asks for it.

## Checks

| Command | Needs |
| --- | --- |
| `npx eslint .` | nothing. There is no `lint` script |
| `npm test` | nothing |
| `npm run test:agent` | a live world with cheats on |
| `npm run challenge` | a Paper server with RCON |

There is no CI, so run lint and unit tests yourself and put the results in the PR.

Baseline on 2026-12-24 (Node 22.24.0, Windows 11), so you can tell new failures from old ones:

- `npm test`: 89 of 89 pass.
- `npx eslint .`: fails with 232 errors in 122 files checked. 32 are parse errors, because `eslint.config.js` sets
  ES2021 while the code uses static class fields and top-level `await`; files with one are not linted any further. 76
  are `no-undef`, nearly all Node globals such as `process`, because the config only declares browser globals. The rest
  are mostly `semi`, `no-floating-promise` and `require-await`. Do not add to them.

## Layout

- `main.js`, `settings.js`: entry point and user settings
- `src/agent/`: the agent; `commands/` is what the model can call, `library/` the skills behind it
- `src/models/`: LLM providers and the prompter
- `src/mindcraft/`, `src/process/`: MindServer, web page, agent processes
- `src/utils/`: game data, bot creation, tick loop
- `profiles/`: bot profiles; `profiles/defaults/` holds the base prompts and modes
- `patches/`: changes to npm packages
- `tests/`: `unit/`, `agent/` (in-world), `challenges/` (benchmarks, with their own `AGENTS.md`, which agents must not edit)
- `bots/`, `sessions/`: runtime data, ignored by git except the two templates in `bots/`

## Conventions

- ES modules, 4-space indent, semicolons. Functions are camelCase; local variables and fields are often snake_case.
  Match the file you are in.
- ESLint rejects floating promises, `async` functions without `await`, undefined names and missing semicolons.
- Comments explain why, often with the failure that led to the code. Keep them when editing.
- Long-running skills check `bot.interrupt_code` and stop soon after it is set. An action that has not stopped after
  10 seconds gets the agent process killed.
- Skills report with `skills.log(bot, ...)`. The `/** ... **/` block inside an exported skill is shown to the model,
  so write it for the model.
- Per-tick work registers with `onTick` in `src/utils/tick.js`, never with its own `physicsTick` listener, and must be
  cheap. Slower automatic behaviour belongs in a mode.
- Do not store the agent or other outside objects on the mode controller: model-written code can reach it.
- A new setting goes in `settings.js`, and in `src/mindcraft/public/settings_spec.json` to be settable from the web page.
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
