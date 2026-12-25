# Architecture

How the code works today. It is plain JavaScript (ES modules) on Node, with no build step. A bot is a
[mineflayer](https://github.com/PrismarineJS/mineflayer) client: it speaks the Minecraft protocol itself, and no
Minecraft game client is involved.

## Processes

```
main.js  (one process)                              one child process per agent
  src/mindcraft/mindcraft.js   starts and stops ──► src/process/init_agent.js
  src/mindcraft/mindserver.js  web page, hub  ◄──► src/agent/mindserver_proxy.js   (socket.io, localhost)
                                                    src/agent/agent.js ──► mineflayer ──► Minecraft server
                                                                       └─► src/models/* ──► LLM API
```

## Startup

1. `main.js` reads `settings.js`, then applies `--profiles` and environment overrides (`MINECRAFT_PORT`,
   `MINDSERVER_PORT`, `PROFILES`, `SETTINGS_JSON` and others). It starts the MindServer and calls `createAgent` for
   each profile.
2. `createAgent` in `src/mindcraft/mindcraft.js` registers the agent with the MindServer, pings the Minecraft server
   for its version (`src/mindcraft/mcserver.js`; port `-1` scans for a LAN game), and starts an `AgentProcess`.
3. `src/process/agent_process.js` spawns `init_agent.js` and appends its output to `bots/<name>/output.log`. A process
   that exits with an error is restarted with its memory, unless it lived less than 10 seconds.
4. `init_agent.js` connects to the MindServer, which sends it its settings. `src/agent/settings.js` is an object
   filled in at that point, so code in the agent process must not read settings before then.
5. `Agent.start` in `src/agent/agent.js` builds the action manager, prompter, history, coder and self-prompter, then
   calls `initBot`, `watchAggro`, `installReflexes` and `initModes`. On spawn it sets up vision, chat handlers and the
   update loop, and sends `init_message` to the model.

## Main modules

| Path | Role |
| --- | --- |
| `src/agent/agent.js` | The agent: message handling, chat output, bot events, the 300 ms update loop |
| `src/agent/action_manager.js` | Runs one action at a time; interrupts, timeouts, resuming |
| `src/agent/commands/` | What the model can call: `actions.js`, `queries.js`, `target.js`, and parsing in `index.js` |
| `src/agent/library/skills.js` | What the bot can do in the world. About 7,000 lines |
| `src/agent/library/world.js` | Reading the world: nearby blocks, entities, inventory |
| `src/agent/modes.js`, `combat.js` | Automatic behaviours, and the shared combat decision |
| `src/agent/reflexes.js` | Per-tick reactions |
| `src/agent/history.js`, `self_prompter.js` | Conversation and memory; the loop that pursues a goal |
| `src/agent/coder.js`, `library/sandbox.js`, `membrane.js`, `lockdown.js` | Model-written code and its sandbox |
| `src/agent/vision/` | Renders the bot's view for vision models and the web page |
| `src/models/` | LLM providers and `prompter.js` |
| `src/mindcraft/` | MindServer, saved sessions, message log, web pages in `public/` |
| `src/utils/mcdata.js`, `tick.js` | Creating the mineflayer bot, game data; the physics-tick loop |
| `src/mindcraft-py/` | Python wrapper that starts the MindServer |
| `patches/` | Changes to npm packages, applied by `patch-package` after `npm install` |

## LLM and profiles

A profile is a JSON file (`andy.json`, `profiles/*.json`) with a name, a model, and optionally prompts, modes and
examples. `profileDefaults` in `src/utils/profiles.js` fills in missing keys from the base profile named by
`base_profile` in `settings.js`, over `profiles/defaults/_default.json`. Keys are replaced whole: a profile with its
own `modes` gets none of the default ones.

`src/models/prompter.js` makes up to four models from the profile (chat, code, vision, embedding) and fills in
placeholders such as `$STATS`, `$INVENTORY`, `$MEMORY` and `$COMMAND_DOCS`. `src/models/_model_map.js` finds providers
by loading every file in `src/models/` and reading each class's static `prefix`. A provider implements `sendRequest`,
and where supported `sendVisionRequest` and `embed`. `src/models/mock.js` is a scripted model for tests. API keys come
from `keys.json`, then the environment (`src/utils/keys.js`).

A conversation turn, in `Agent.handleMessage`:

1. The message goes into `History`, with a log of what the modes did since the last turn.
2. `promptConvo` returns the full reply. Replies are not streamed.
3. If it ends in a fenced `command` block holding JSON, the text before it is said in chat and the command runs.
4. The command's result goes into the history and the model is asked again, until it replies without a command, a
   command returns nothing, or the turn is interrupted or reaches its limit.

When the history reaches `max_messages`, the oldest three quarters are summarized into a text memory by the model.
Memory is saved in `bots/<name>/memory.json`. With a goal set, `SelfPrompter` keeps calling `handleMessage`.

## Commands, actions and skills

Command definitions have a `!name`, typed `params` and a `perform` function. Players can type `!name(...)` in chat;
the model uses JSON blocks. Most actions go through `runAsAction` to `ActionManager.runAction`, then to functions in
`skills.js`.

One action runs at a time. A new one sets `bot.interrupt_code` and waits for the old one to return, so **every
long-running skill must check `bot.interrupt_code`**. If an action does not stop within 10 seconds the agent process is
killed and restarted. Skills report to the model through `skills.log(bot, ...)`.

`!newAction` has the model write JavaScript against `skills` and `world`. It is off unless `allow_insecure_coding` is
set. The code runs in an SES compartment and sees the bot through a proxy that blocks some properties, including
`_client`. The `/** ... **/` comment inside a skill function is the documentation the model is given.

## Modes, combat and reflexes

Three layers act without the model:

- **Modes** (`modes.js`) run in list order every 300 ms. A mode that wants to act calls `execute`, which runs it as an
  action. Some interrupt any action (`self_preservation`, `unstuck`, `self_defense`); others run only when idle
  (`hunting`, `item_collecting`, `idle_staring`). The profile sets which are on.
- **Combat** (`combat.js`) makes one decision per round and gives it to whichever of `self_preservation`,
  `self_defense` or `aggression` owns it.
- **Reflexes** (`reflexes.js`) run at 20 Hz through `onTick` in `src/utils/tick.js`: fireballs, phantoms, shield, lava
  and edges, hollow blocks. Handlers run `early` (before the pathfinder) or `late` (after it, with the last word).

## MindServer

`src/mindcraft/mindserver.js` is an Express and socket.io server on `localhost:8080`. It hands out settings, relays
bot-to-bot messages, starts and stops agents, saves sessions and serves the web page. It polls agents for state every
second and for view frames every half second while a page is watching. It has no authentication; it relies on listening
only on localhost. An agent exits when its MindServer connection drops.

## Where movement, looking, chat and connection are decided

There is no interface between agent code and mineflayer. Skills, modes and reflexes use the mineflayer `bot` directly,
and also store their own state on it (`bot.modes`, `bot.output`, `bot.interrupt_code`, `bot.in_combat` and others).

### Connection

- `initBot` in `src/utils/mcdata.js` is the only place agents create a bot. It passes username, host, port, auth,
  version and view distance to `createBot`, then loads the pathfinder, pvp, collectblock, auto-eat and armor-manager
  plugins between the `early` and `late` tick phases.
- It replaces `bot._client.write` to hold `position`, `position_look` and `look` packets to one per 50 ms. While one
  is waiting, later ones are dropped, and the one that waited is sent with its original data. It also replaces
  `_client.emit` to swallow `PartialReadError`, sets the hitbox size, and accepts resource packs.
- mineflayer reports its client brand as `vanilla` by default, and `initBot` does not change it.
- `src/agent/connection_handler.js` classifies kicks and disconnects. The process exits on any of them, and
  `AgentProcess` handles the restart; the `isFatal` value is not used.
- On login the bot sends `/skin set URL ...` or `/skin clear` as chat (`agent.js`).
- `services/viaproxy/` is an optional proxy for unsupported server versions.

### Movement

Several places set the movement keys, and the last to write in a tick wins:

- **Pathfinder**: `mineflayer-pathfinder`, heavily changed by `patches/mineflayer-pathfinder+2.4.5.patch`. Its
  `monitorMovement` steers on every physics tick, including sprint-jumping on long level stretches. A reflex can pause
  it with `bot.pathfinder.holdUntil`.
- **Skills**: most travel goes through `goToGoal` in `skills.js`, but many skills create their own `Movements` and call
  `bot.setControlState` themselves (melee, bow fights, swimming, escaping lava, placing blocks, doors).
- **Modes and reflexes**: `self_preservation` holds jump in water; reflexes take over the keys, and the lava guard
  writes `bot.entity.velocity` directly.
- **Physics**: `prismarine-physics` inside mineflayer, also patched, simulates the player at 20 Hz.
- In `cheat` mode, travel and building use `/tp` and `/setblock`.

### Looking

- Everything uses `bot.look(yaw, pitch, force)` or `bot.lookAt(point, force)`. There is no shared camera controller.
- With `force` true the view snaps to the target at once. Combat, aiming, reflexes and most precise placement do this.
- Without it, mineflayer turns what it sends at a constant 3 radians per second, while `bot.entity.yaw` jumps to the
  target immediately. Path following looks this way, straight along the path with pitch 0.
- `idle_staring` in `modes.js` is the only idle look behaviour: it watches a nearby entity or picks a random direction,
  and only while no action is running.
- mineflayer rounds turns to steps of the vanilla mouse sensitivity.
- Phantom hits and nearby `strike` attacks do not turn the bot first.

### Chat

- **In**: `respondFunc` in `Agent._setupEventHandlers` takes `whisper` and `chat` events. Open chat is ignored when
  another agent is in the game. Messages within `listen_cooldown` (1 s) are answered together. Otherwise the answer
  is sent as soon as the model returns, with no typing delay.
- **Out**: replies go through `routeResponse` to `openChat`, which translates, removes line breaks and calls `bot.chat`.
  Text over `max_ingame_chat_chars` is cut; mineflayer splits longer messages into 256-character ones, sent back to
  back.
- By default chat also shows the command used (`show_command_syntax: "full"`) and mode narration such as
  "Picking up item!" (`narrate_behavior`). Both are settings.
- `cleanKill` in `agent.js` ("Exiting."), and the cheat paths and `/skin` above, call `bot.chat` directly and bypass
  `openChat`.
- The base prompt (`conversing` in `profiles/defaults/_default.json`) tells the model it is an "AI Minecraft bot" and a
  "robot".
- Bots talk to each other through the MindServer (`!messageBot`), not game chat. Speech is in `src/agent/speak.js`.

## Tests

See [tests/README.md](../tests/README.md). `tests/unit/` needs nothing running. `tests/agent/` needs a live world, and
`tests/challenges/` a Paper server. None of them calls an LLM.
