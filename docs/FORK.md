# Fork workflow

`GS-Rionnag/mindcraft-plus` is an independent fork of
[mindcraft-bots/mindcraft](https://github.com/mindcraft-bots/mindcraft). It takes changes from upstream; sending
changes back is not a goal for now. Upstream's credit and [LICENSE](../LICENSE) (MIT) stay in place.

## Branches and remotes

| Name | What it is |
| --- | --- |
| `main` | Our default branch. All our work lands here by PR. |
| `develop` | Untouched mirror of upstream's `develop`. Never commit to it. |
| feature branches | Cut from `main`, merged to `main` by PR. |
| remote `origin` | Our fork. |
| remote `upstream` | `mindcraft-bots/mindcraft`, fetch only. |

A new clone needs the upstream remote added, with push disabled:

```bash
git remote add upstream https://github.com/mindcraft-bots/mindcraft.git
git remote set-url --push upstream DISABLED
```

GitHub tooling can default to the parent repository of a fork. Always name ours:

```bash
gh pr create -R GS-Rionnag/mindcraft-plus --base main
```

Never push, or open a PR, issue or comment, on `mindcraft-bots/mindcraft`.

## Syncing from upstream

1. Fast-forward `develop`. This needs no checkout, and git refuses it if it is not a fast-forward. Never force it:
   a refusal means `develop` has a commit it should not have, or upstream rewrote its history.

   ```bash
   git fetch upstream
   git push origin upstream/develop:develop
   ```

2. Open a PR that merges `develop` into `main`:

   ```bash
   gh pr create -R GS-Rionnag/mindcraft-plus --base main --head develop --title "Sync upstream develop"
   ```

3. If it conflicts, do not resolve on `develop` (GitHub's conflict editor would commit there). Close it, and merge
   on a branch of our own, then open the PR from that branch:

   ```bash
   git fetch origin
   git switch -c sync/upstream-YYYY-MM-DD origin/main
   git merge origin/develop
   ```

4. Run the checks in [AGENTS.md](../AGENTS.md), after a fresh `npm install` if `package.json` or `patches/` changed.
5. Merge the PR with a **merge commit**, never squash or rebase. Git needs upstream's commits in our history, or the
   next sync brings the same changes and conflicts again. Do not let GitHub delete `develop` afterwards.

   ```bash
   gh pr merge <number> -R GS-Rionnag/mindcraft-plus --merge
   ```

## Differences from upstream

Every PR that makes this fork differ from upstream updates this list. Say what differs and which files, so that
whoever resolves the next sync knows what to keep.

- Project docs: `docs/ARCHITECTURE.md`, `docs/FORK.md`, `AGENTS.md`, `CLAUDE.md`, and the fork note at the top of
  `README.md`.
- Install: packages with a patch are pinned to the patch's exact version, and `postinstall` fails on a patch error or
  version mismatch (`package.json`; the `minecraft-data` patch is renamed to 3.120.0, same content). When a sync changes
  a patch or one of these versions, change both together.
- Node 24: `node-canvas-webgl` (and so `gl`) is an optional dependency that `src/agent/vision/camera.js` loads when a
  camera starts, so without it only the camera is missing. `vision_interpreter.js` tells the model so. The Node version
  in `README.md` follows from this.
- Custom client, setting `body: "client"` (default `mineflayer`, unchanged). New and only ours: `client-mod/`, `src/body/`,
  `tests/client/`, `tests/remote/`, `tests/unit/client_body.test.js`, `tests/unit/travel_*.test.js`, `tests/unit/run_view.test.js`, `tests/unit/mining.test.js`, `tests/unit/digging.test.js`, `tests/unit/game_clock.test.js`, `tests/unit/stair.test.js`, `tests/unit/screen.test.js`, `tests/unit/look_around.test.js`, `tests/unit/fight.test.js`, `tests/unit/fight_hard.test.js`, `tests/unit/fight_critical.test.js`, `tests/unit/gaze.test.js`, `tests/unit/reflexes.test.js`,
  `tests/unit/orders.test.js`, `tests/unit/orders_asked.test.js`, `tests/unit/meetings.test.js`, `tests/unit/question.test.js`,
  `tests/make_fight_facts.js`, `src/models/claude_open.js`,
  `tests/unit/recipes.test.js`, `tests/make_recipes.js`, `tests/unit/outside_agents.test.js`, `tests/unit/see_all.test.js`,
  `tests/wall/`, `tests/unit/wall.test.js`, `tests/unit/public_page.test.js`, `tests/unit/client_courses.test.js`, `tests/unit/company.test.js`, `tests/unit/name_tags.test.js`, `tests/unit/tag_numbers.js`, `tests/unit/use_and_trade.test.js`,
  `tests/unit/remember.test.js`, `tests/unit/get_iron.test.js`, `tests/unit/home.test.js`,
  `tests/unit/recording.test.js`, `tests/unit/film_room.test.js`, `tests/unit/big_*.test.js`,
  `tests/unit/path*`, `tests/unit/helpers/`,
  `human_limits.json`, `profiles/outside_agents.json`, and `memories/` in `.gitignore`. Hooks to keep in shared files:
  - `src/agent/agent.js`: `start` ends by calling `startBody`, which holds everything that needs mineflayer.
  - `src/process/init_agent.js`: picks `ClientAgent` or `Agent`.
  - `src/agent/commands/index.js`: `replaceCommands`, and `exampleBlock` so that the docs never show a missing command.
  - `src/agent/self_prompter.js`: a goal that was stopped while the model answered says nothing more about ending itself.
  - `src/agent/mindserver_proxy.js`: uses the agent's own `getFullState` if it has one, passes on `switch-to-sight`, and
    `sendOutputToServer` has a third param, `logged`.
  - `src/mindcraft/mindserver.js`: `switch-to-sight`, and `bot-output` that is not to be logged. `sessions.js`: `syncDir` leaves out
    `see_all` folders, and `restoreSession` keeps `not_in_sight.json`. `public/index.html`: the vision mode on an agent's card.
  - `src/mindcraft/mindcraft.js`: no server lookup with `client`.
  - `src/models/prompter.js`: `promptBeside`, a question beside the conversation, and `quick_model`. `src/utils/mcdata.js`: `isCreature`.
  - `settings.js` and `settings_spec.json`: the settings `body`, `client_walk`, `show_creature_choices` and `creature_questions_per_hour`. `client_walk` is
    `walker`, `calm` or the name of a style in `src/body/calm/styles/`. `package.json`: `ws`, `test:client`, `wall`, `wall:public`, and the
    MCP SDK (`@modelcontextprotocol/server`, and `client` for tests).
  - `src/models/claude_code.js`: keeps what is wrong, for the owner, in `problem`, knows an expired sign-in, and tells the model
    in one plain sentence what the CLI adds of its computer and account. E-mail addresses go out of every answer. Its prompt files
    are deleted also when the process ends during an answer, and those of killed processes at the next start
    (`tests/unit/claude_code.test.js`).
  - `eslint.config.js`: leaves out `client-mod/`, and the code in `tests/client/courses/candidates/` and `ideas/`.
  - `tests/challenges/` is as upstream has it, but `tests/client/courses/` uses `lib/cell.js`, `lib/job.js`, `lib/suite.js`
    and `lib/parts.js` of it. After a sync that changes these, run `node tests/client/courses/run.js`.
