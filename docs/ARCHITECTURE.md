# Architecture

How the code works today. It is plain JavaScript (ES modules) on Node, with no build step, apart from the Java mod in
`client-mod/`. A bot is normally a [mineflayer](https://github.com/PrismarineJS/mineflayer) client: it speaks the
Minecraft protocol itself, and no Minecraft game client is involved. With the setting `body: "client"` it plays through
the owner's own client instead, see [Playing through the owner's client](#playing-through-the-owners-client). The rest of
this document is about mineflayer unless it says otherwise.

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
| `src/body/`, `client-mod/` | Playing through the owner's own client |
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

## Playing through the owner's client

Milestones 1 and 2 of [the design](superpowers/specs/2026-12-25-custom-client-design.md). For use, see
[client-mod/README.md](../client-mod/README.md).

```
in the agent process                                                                          in the client
ClientAgent (LLM) ─┬─► TaskRunner ──► skills ──► ClientBody ──► ClientLink ◄── WebSocket ──── mod, client-mod/
OutsideAgents ─────┘                  src/body/skills/              ▲  127.0.0.1, token
                                                                    └── WebSocket, /agent ─── mcp.js ◄── stdio ── Claude, Codex
```

### Node side, `src/body/`

- `ClientAgent` extends `Agent` and replaces `startBody`, chat output and the event handlers. `init_agent.js` picks it by
  the `body` setting. mineflayer is still imported, through the shared command files, but no mineflayer bot is made, and
  `mindcraft.js` does not look for a server. `agent.bot` is a small record for what shared code keeps there (`output`,
  `interrupt_code`, `modes`).
- `client_commands.js` is the whole command list in this mode, put in place by `replaceCommands`. Names and params are
  those of the mineflayer commands.
- `TaskRunner` runs one task at a time: takes control, runs the skill, reports `{status, message}`. It knows drivers only as
  objects with a name, see [Outside agents](#outside-agents). After the owner stops it, it refuses tasks until `allow()` (a new request) or
  `resume()`, which runs the unfinished task again. A task that was asked for before the stop never runs after it, and the
  owner gets the controls back whichever way the bot was stopped.
- A stop ends a period, and only the owner's next request or `/bot resume` begins another. A turn, command, goal or timer of
  the brain belongs to the period it was begun in (`AsyncLocalStorage` in `ClientAgent`) and can do nothing after it, however
  late the model answers. New ways for the brain to act need no code of their own for stops, as long as they begin in
  `_turn` and act through commands. A goal that is stopped or ended gives up its `SelfPrompter`, and the next one gets a new
  one, so that it does not wait for the model to answer for the old. `/bot resume` brings a stopped goal back, unless
  `!endGoal` or a new goal came since. `tests/unit/owner_stops.test.js` plays stops and everything else in random orders.
- Control goes back to the owner when a turn ends with no goal set. The one exception is a player in deep water, who would
  drown with the owner away: `TaskRunner.release` then keeps the controls for no driver, holds jump and does nothing else,
  and the label says "Keeping you afloat". Under a roof that does not help, so the label and the outside agents' `status`
  and `stop` then say how many seconds of air are left. Let go in the air, such as off a bank, it waits until the player
  has come down before it decides. Where it never saw the ground below, it
  lets go once for up to 2.5 seconds to feel whether the player can stand there. It ends when the player stands on something or the
  water is known to be low, another task begins, or the owner touches a key or the mouse or stops the bot in any other way, which gives the controls back at once as always.
- When no model can be made from the profile (`"model": "none"`, no API key), `ClientAgent` puts the mock model in its place,
  never asks it anything, and answers `/bot` with the reason. When a model fails while in use, a provider may leave a text
  for the owner in `problem`; `ClientAgent` shows that in place of "My brain disconnected".
- `ClientLink` listens; the mod connects. Port and token are in `~/.mindcraft-plus/client.json`
  (`MINDCRAFT_CLIENT_FILE` overrides the path). It refuses a wrong token, any browser (an Origin header, or a Host that is not this PC), and a second mod.
- `skills/mine.js` finds, digs and picks up; `use.js` eats and places; `names.js` knows what "wood" and "grass" mean. They
  hold the buttons with `hold(keys, on)`, which ties them to one or several blocks. `digProblem` in `mine.js` decides what is
  not safe to dig.
- `digAll` in `mine.js` is how everything is dug: one press for all blocks within reach. It asks its caller before each block
  what is still to go, for lava can show behind the last one. `skills/line.js` finds the view that goes through the most of
  them one behind the other, and how far the view may lean to the next while this one still cracks. The game waits 5 ticks
  after each block, and the view moves in those. `node tests/client/digging.js` measures the ticks from a break to the next crack.
- `skills/stair.js` digs down and gets up to the surface, always by a stair: never what the player stands on, and each block
  comes into view before the next step. What it may dig is the list `NATURAL`; anything else may be somebody's build.
  What it may not dig is also a block that holds a torch, a door or the like (`heldBy`). `skills/place_block.js` places one block
  against a side of another, for other skills to use. When lava or water comes in it stops for good: from a stair down it
  climbs out, and above a stair up it closes the hole, since lava runs down after one. Its report says which of them worked.
- `outside.js` tells whether the player is out in the open, from `sky` in the state (the daylight where its eyes are) and what
  was seen around it. `skills/pit.js` tells the foot of a pit or ravine from that. `body.way_out` is where it last was so, which is the way out of a cave or mine it went into.
- `skills/screen.js` is the hands in an inventory screen. `Work` compares every click with what the game's rules make of it
  (`afterClick`), and after a misclick puts down what is on the cursor and looks again. `inScreen` closes the screen
  whatever happens. `container.js` gets to a chest, table or furnace and opens it, `items.js` equips, discards and uses
  chests, `craft.js` crafts and smelts. Counts in reports come from the player's inventory, not from what was clicked.
- **The model makes the tactical choices**: whether to fight, hit once, shoot, block, keep away or flee, and down to what health. Each is a task,
  and each ends with the facts in one line (`situation` in `skills/danger.js`). Only what is too fast for a model is decided in code.
- `human.js` has what a person's hands can do: reaction time, turning speed, clicks and key changes a second. The mod gets it with `take`.
- `skills/fight.js` is `attack`, `hitOnce`, `shoot` and `attackPlayer`. `Fight` decides in every state whom to face and where to step: in when
  the weapon is ready, out while it is not, away from a creeper that is lit. The mod does what a tick late would miss: it follows the
  creature with the view, clicks when that hits, and lets an arrow go. `skills/evade.js` has `flee`, `keepAway` and `raiseShield`.
  Who hit from out of view is only guessed, from who stands there after a look. The guess is told as one and used to get away, never to hit.
  `blowAt` in `foes.js` gives the orders for one blow, and can be used beside a walk. The mod keeps an order to hit until it gets another, so
  whoever gives one ends with `Stance.rest`. Letting go of `use` with a drawn bow shoots, so take another slot first (`Fight.putBowAway`).
  `foes.js` tells `isThreat`, who may be hit back, from `attacks`, who is told of and got away from: also a player, a wolf or a golem.
  `skills/foes.js` says who is a threat, who is spared and what the best weapon is; `skills/footwork.js` which keys lead somewhere while the
  eyes are on something else, over ground that was seen. A player is attacked only through `attackPlayer`, and the brain gets to that only
  when the owner asked for an attack on that name (`ClientAgent.ownerNamed`), since what other players write reaches the brain too.
- Where there is room, and time for it, a blow falls out of a jump (`_jumpsToHit`), which does half as much again. The mod holds a click back in the air until late on the
  way down. The view holds still meanwhile: it looks from where the blow will fall, and waits for an enemy the last blow threw up. Bare hands hit again
  before the enemy is down, so with them it does not jump. `node tests/unit/criticals.js 40` compares simulated fights with and without. What blows do, for the choice of the weapon and for what the model is told, is in `skills/foes.js`.
- An enemy that comes over ground without a straight line, such as down a slope, is waited for with the eyes on it (`Fight._comes`). On the way to one
  that does not come, `eyes_on` keeps the view on it wherever the path allows. `tests/client/lib/gaze.js` measures that in every fight of `fights.js`:
  the share of the time with the enemy within 15 degrees of the middle, and the turns away without a reason.
- `reflexes.js` is what the bot does without being asked, and `ClientModes` the modes that switch it, with the interface of the ones in
  `modes.js`. `react(state, above, fights)` says what to do about a state, and `TaskRunner` asks it whenever a skill waits for the next
  one (`TaskContext.nextState`), and between two tasks of a driver. It is done while the skill waits; then the view and slot are as
  the skill had them, and it goes on. It does not walk on by itself, since it stands elsewhere now: a skill that remembers which keys it holds
  looks at `ctx.disturbed`, as `Stance` and `Traveller` do. A skill must judge by the state it gets, not by the one before it. What a skill sees to
  itself is in `ctx.sees_to`: a walk finds its own way to air and out of flames, and no reflex comes in for those. In mid-jump only lava does.
  Only something that matters more interrupts a reflex. It never takes control: without it nobody is asked. A task that fights itself
  is marked `fights` in `TASKS`.
- By itself the bot only gets out of lava, fire and water without air, and away from a creeper that hisses. What to do about any other
  creature comes in at one place: `TaskRunner.choose({do, leave, ids, types}, driver)`, with `kill`, `away` or `ignore` and the health to get
  away at. `meetings.js` calls it, by the orders the model wrote. Without a choice a task goes on whatever comes.
- **What to do about creatures is the model's decision, written down before**: standing orders, one to a line, such as
  `2 or more zombies, health up to 12: away, leave at 10 (no armour)`. `orders.js` reads and writes that text. A line that cannot be read
  is refused with the reason, never guessed at. The code must not choose, rank or hide a choice, also not by the order or the words in
  which it tells of them: `ordersHelp` shuffles them and gives numbers in place of advice. The order of the lines is the model's, and is the priority.
- `meetings.js` finds in every state the first line that fits each creature, and passes on what it says to do. A creature that no line fits
  is left alone, and the driver is told when it hits. An order counts for the driver who wrote it, in all its jobs and between them; it rests
  in a task that is marked `fights`. To kill or hit players, pets, villagers and creatures with a name takes the
  owner's own word (`ownerNamed`): the name and a word for an attack in one line, with no no in it or since, and for one job, not for good.
  Each decision is a line for the owner, and each meeting a line in `bots/<name>/meetings.jsonl`: what there was to see, what was chosen by
  whom, and what it cost. The orders are in `orders.json` beside it, for a restart of the agent process.
  A fight closes the screen the job works in. A task with `goes_on` (crafting, trading, giving) keeps its params to what is left to do with
  `ctx.left`, and is begun again after it. Any other ends there and says how far it got. Clicks do not wait for a state, so `Work` asks before
  each of them whether something else has to be done (`ctx.attend`).
- A driver that has written none is asked once, beside its first job, which does not wait: the brain with `Prompter.promptBeside`, an outside
  agent in the first answer to that job. It writes them with `!setOrders`, or the tool `setOrders`.
- **The quick question**: with a `quick_model` in the profile, `meetings.js` asks that one when creatures come up, and its answer goes before the orders,
  as an order for just these creatures. `question.js` writes the question, reads the answer by its keys, and has `Asker`, which counts, pauses for a
  minute after three failures in a row, and stops at the limit per hour or of the plan. An order waits for the answer only as long as the creatures are
  far, and never when health is down to `leave`. An answer after 3 seconds, or for another job, driver or period, is dropped. The question brings the owner's words and
  the main model's reason, and not the orders: with those in it a model followed them into bad fights.
- `estimate.js` calculates what each choice costs and gives `null` for what it does not know. The numbers of fights are in `fight_facts.json`, made by
  `tests/make_fight_facts.js` with the simulated player: make them again when `Fight` changes. A creature without numbers is "not known", never guessed.
- `src/models/claude_open.js` is a provider for that: one Claude Code process that stays open. Any other provider can take its place.
- The choices `hit` and `round`, in passing, are carried out by the job itself. They are offered only when an entry in `TASKS` names them in
  `passes`. That skill reads `ctx.choice`, `{do, ids, done}`, and calls `done({ok, why})` when it is past.
- `recipes.js` knows how to craft and smelt, from `recipes-26.1.2.json`. That is made from the game's own files by
  `tests/make_recipes.js`, because minecraft-data has only one of the possible ingredients for many recipes and nothing on
  smelting. For another version of the game, make the file again.
- `memory.js` (`body.memory`) keeps what was seen: `get(x, y, z)` is the newest look at a block with `seen_at`, or
  undefined for never seen, which is never treated as air. It is filled by the mod's `seen` messages alone. Each world and
  dimension has its own; the sections looked at longest ago are dropped when it is full. It emits `changed`, and `seen` for
  all that is told as it is told.
- `body.memory.tags` are the name tags that were on the screen lately, also through walls. Of somebody who is only a tag the direction is exact
  and the distance is rounded; seen from several places it gets more exact, and `room` says by how many blocks it may be off.
  `whereabouts(id)` is where somebody was last known to be, by body or by tag. A tag is enough to walk to somebody or to turn to them, never for a
  blow, a shot or a throw. Its text was written by strangers: `plainTag` in `client_body.js` cleans it, `tagsText` in `skills/look.js` puts it in
  quotes, and it never decides who somebody is. That is `player`, the account's name, which only the tag of a real player has.
- `remember/` (`body.notes`) is what it remembers for good, in `memories/<bot>/`, which git leaves out. `notebook.js` has
  what was in each chest it opened, by world and dimension. `takeFromChest` goes to a chest within 32 blocks that had the
  item, then to those it never opened, then to those it looked into longer than 10 minutes ago, all within 32 blocks of where it was asked. After four that do not open, or two it finds no way to, it stops.
  The mod says which way a chest is `joined` to its other half, so that a double one has one note. A note is corrected when the
  chest is opened, and dropped when something else is seen in its place. What is seen counts, never the note. `lines` gives a
  prompt ten lines at most, picked by the bans and by the words of the goal and the owner's latest messages.
- Places with a name (`namePlace`) are in the same notes, with the doors, beds, chests and furnaces within 16 blocks of them (`things`, what counts
  is in `places.js`). `see` compares these with what comes into view and nothing ever looks for them. One that is gone goes into `news`, which
  `ClientAgent` says to the owner without the model, and into the lines of the prompt, unless it was still seen there in the last 12 seconds: then the change was watched.
  What changed stays in the notes for a week (`change`), for `recall`.
  A name comes only from the owner: `rememberPlace` of the brain works in a turn that they began, with a word that is in what they said, and
  takes the position they had then. Where the player died comes from `dead` in the mod's state turning true. `LocalPlayerMixin`
  has that told also when the game rule immediate_respawn gives a new life before the tick ends.
- `remember/yours.js` has what the owner told it to leave alone, in their words, in `yours.txt`. The program only adds lines, and the
  owner may edit it. The model says which block is meant, but the ban holds in code: `atBlock` opens nothing that is under one, and `mine.js` does
  not dig it. The brain's commands take the words from the owner's own message, and work only in a turn that it began. Only `leaveAlone` also takes their latest words later,
  since a goal can go on after one look at the block. `mayOpenAgain` first has the program ask the owner, and lifts the ban only in the turn that their next message begins, unless that is a refusal or the same request again. `Notebook` reads the bans of
  all bots, from every folder in `memories/`, and lifts one in the file it is in. The other notes are the bot's own. What
  an outside agent says is marked as told by it, and it cannot lift what the owner said.
- `remember/store.js` writes a file beside the old one, forces it to disk, and keeps the one before for when it is damaged. What the
  owner says of a place goes into both at once (`sure`), so that the copy brings no old home back. When a copy had to be used, the owner is told.
  A line in `places.txt` of a `kind` it does not know is written back as it is.
- A server is a new world at every visit, because another world may be behind the same address. The mod names it
  `server:<mark>#<visit>`. The mark is an HMAC of the address (`ServerMark`), with a random key that stays in the game's folder, so
  the address is in no message, prompt, log or file. The owner names a server once (`nameServer`), and at the next visit with that
  mark the name is taken by itself. It is a guess then, and so is a name the owner has just given: the notes under it are only
  read, and new ones are kept in a folder of the visit. The first noted chest, or thing at a place with a name, that is seen where it was makes it certain. The visit's notes
  then go into those of the name, which are corrected from there on. Two chests that are not there, and nothing that is, set the name aside
  for the visit, until something is seen where it was. What is gone from a place with a name does not count for that: it was more likely taken.
  A place that the owner names or forgets on the visit does so under the name too, whether or not that became certain.
  When neither happens, the visit's notes go under the name when the next visit begins, and replace nothing. Without a name they are
  dropped then. Until the owner has said the name themselves on this visit, or a chest has confirmed one that they gave once, bans from all servers
  hold. A name that an agent gave, or the model without the owner having said it, does not count for that (`told`). Bans of visits without a name, and of every name that was right at the same mark (`had`), hold until they are lifted.
- `skills/look_around.js` is the one way to look around for something. `lookAround` has the mod turn the head round in one
  movement (`LookRound` there), asks a function in every state whether there is something, and a reaction time later has
  the head come to rest, which the mod does out of the speed it has, where the thing is well on the screen (`restingPlace`).
  Only `lookAt` puts the crosshair on it (`exact`); what digs or clicks aims for itself when it gets there. `glanceAt` in
  `look.js` looks in the same way to a place that is known. `Lookout` is that function for things: it collects what the mod
  tells while it is in view, and keeps asking for views, so that small things are noticed too while the head turns. It
  begins with the side where such a thing was seen last, else with the side less seen. Within 24 blocks nothing went by
  unnoticed in the game (`node tests/client/look_around.js notice` counts it); further off it looks a second time, slower,
  before it says that there is none, unless it is a creature or nothing that far can be seen here. `glance` is what one sees
  at first sight: what was told just now, and what is remembered and still on the screen, since the mod tells a block that
  stays in view only every 8 seconds. What was seen before is gone to without looking around. `practice/limits.js` reads the numbers of the person from `human_limits.json`, at every look.
- `skills/walk.js` has `goTo` and `travelTo(ctx, target, near)`, which other skills use to get somewhere. `skills/travel.js`
  does the work: it asks the planner in `path/` for moves over the memory, heads for the furthest block of them that a
  straight line leads to (`skills/ground.js`), and does jumps over gaps, swimming, ladders and doors one at a time. It plans
  again when a block on the way is not what it was, when it is off the way or stuck, on a way round or through water when it has seen more, and when a way that ended at the edge of
  what was seen can go on.
- On the way the eyes rest near the horizon, where a person looks: `runView` in `skills/run_view.js`, the one place that says how
  high, for every skill that walks. On a slope down one step hides the next. There they come down once, where the ground behind a
  step has to show, and stay there until the slope ends. What a single edge hides it does not look down for: it comes into view by
  walking on. Going about in search of a way it looks at the ground near it. In a tunnel they rest lower, for all of it, since each bend has more ground
  not seen yet: up and down again at every bend is a nod. After a look up, as on a staircase, they stay up for a few blocks.
  While no way is known to a goal far below, they go down to it, or it runs past the hole or the water that leads there, less far when it is only a few steps down in the open. `tests/unit/run_view.test.js` and `travel_view.test.js` hold it to that.
  Eyes that are low after digging come up only as far as the near thing it goes to next. At a door they stay where they are if that
  is on the door. Its lower half is under the picture then, so a door is open or shut as whichever half was seen last.
- `practice/limits.js` reads `human_limits.json`, which says what a person's hands and eyes can do. Nothing else holds such numbers.
- A long plan is spread over several states with `Planning`, while it walks on along the old one.
- Travel does not wait for the answers to `hold` and `aim`: that would cost ticks. A refusal ends it at the next state.
- `skills/follow.js` stays near somebody. `skills/track.js` keeps what was seen of them: the way they took, how fast they go and
  whether they come at the bot. `Companion` walks with `travel`, ends a walk when they do something that calls for another,
  steps aside, and looks for them where they went out of view. Somebody whose name tag is on the screen is `found` though not `in_view`: it walks
  on towards them and does not look round, and `shows` in the goal of `travel` keeps the head from going down so far that the tag leaves the
  screen. After three tries without a way to a tag it goes back to where it got nearest, says so once, and stands there with its eyes on the name.
  It goes on by itself when they are in view with nothing in between, or on ground that leads to it. Where nothing is in the way it walks towards them by itself, since
  `travel` looks at the next block of its way, which so near sways. `skills/give.js` is built on it, and throws only when `skills/toss.js`,
  which flies the item by the game's rules, says that it lands at their feet. `skills/place.js` has `stay` and `moveAway`.
- `skills/creature.js` gets the crosshair on a creature that walks about. `skills/use_on.js` clicks once and tells what was seen
  to come of it: in the inventory, in the blocks around, and on the ground. `skills/trade.js` clicks a row of a trader's list
  (`clickOffer`) and takes one result at a time, so that it makes no trade more than asked.
- `travel` watches the air in every state under water. It keeps the way it swam in by, and when the air left is only just
  enough for the way to air, it drops everything and swims there. Only when the way it came by gets long does it search for a
  shorter one (`AirSearch` in `skills/air.js`), a few milliseconds in a state and no further than the air reaches. A search
  that was cut short is not the same as one that found nothing. When it knows no air, it goes where it has not seen, upwards
  first. When it ends by itself in deep water it gets to air, then to land within 32 blocks, or stays afloat. `travelTo` may
  end in water when it got there, since the skill goes on from there: that skill has to mind the air.
- The way it swam is sure, and what it remembers may be gone. Air it saw only before it set off does not replace that way,
  and air beside or under water is taken as unseen, for the water would have flowed there.
- After a task `TaskRunner` lets go of all keys, except in deep water, where it holds jump. After a stop it never does.
- What it remembers may lead the way. But a jump, or a drop of more than a block, needs a landing that it saw in the last 5
  minutes, since it was last away (dead, in another world, not in the game), and since anything within 2 blocks of it was seen
  to change. `_checkLanding` asks the mod in every state on the way there whether any other landing is in view (`blocksAt`).
  If not, there is a short glance from 2 blocks before the edge: down no lower than shows the landing, and up again as soon as
  it is seen (`_overEdge`), but at first only by 5.5 degrees, since more is a nod. While it is not seen, it slows down, sneaks up
  to the edge and does not leave the ground. Steps of one block get no look.
- On an edge with a drop that hurts, `travel` turns while it sneaks, and does not jump while it still slides to the side. In
  the air it works out where it comes down with the keys it holds, and steers back to the way when that is beside it.
- A plan begins at the middle of a block, and the player may hang half over its edge, or have moved on while it thought. With
  a drop or lava under its middle it first sneaks to the block that holds it (`_homeFirst`). When it did not see what holds
  it (`guess`), it only sneaks until it did. What a block over a drop hides is looked at from the edge, on the way there.
- Close to the next block of a way, `travel` looks to where the way goes on and gets there with the keys, or its view would
  swing at every block.
- Onto a ladder from above it sneaks to the edge, taps forward once from a standstill, brakes, and goes on once it hangs
  there still.
- `calm/` is another way to walk over dry ground, off unless the setting `client_walk` is `calm`. In every tick it tries some
  hundred changes to its plan for the next 22 ticks in a simulator of its own (`physics.js`) and does the best
  (`calm_planner.js`). Turning, pressing keys and coming down ledges cost something, and its hands are as uneven as a person's.
  It thinks in a thread (`thinker.js`), and says seven ticks ahead what the keys do, each with the number of its tick, so that a
  slow thought holds up no key. It knows no water, ladder, door or stairs, and is slow at deep edges
  (`leave.js`): `travel` then goes on with the walker and gives it back later. The walker also sets off for it, and takes over in the
  tick in which it comes to a halt, since people do not stop on their way. It gets the body back only where the planner has seen
  its next blocks and they lie ahead (`scout.js`): elsewhere it only halted again, a second each time. It gives it away only
  where letting go of the keys leads to no fall (`canStop`): in a jump or at a sprint before a rim the walker, which begins with that, went over. With a style (`style.js`, `styles/*.json`: numbers,
  no code) it has habits, such as going left and right over open ground, in moods that come and go. The planner plays each ahead, and drops it when it costs
  time or anything is near. How it was made and measured is in `lab/movement/README.md`.
- Before the first plan `travel` walks towards the goal while it still looks (`_glanceAhead`), over ground that it knows or can stop
  before. Not to a foe: that took it into a creeper. That look goes no further down than 25 degrees while this shows the ground, and under
  a roof no further than the eyes go on: down and up again was a nod where each walk began (`tests/unit/nods.test.js`).
- `skills/ground.js` judges a straight walk by the blocks seen. Unseen is a problem of its own, never air.
- `path/plan.js` plans a way over the blocks that were seen, with `Planning`, which the caller holds and gives a little
  time in every state until it has an answer. It knows no body: it gets the blocks through `get(x, y, z)` and gives moves,
  or the point to look at when the way is not known. Leaves cost more than ground, or it walks out onto
  the crowns of trees that stand below a slope. What each move means is in the comment on `Planning`.
  Where nothing was seen it takes ground to be there, and under a ladder more ladder.
  `path/blocks.js` says what a block is for a body, by name where its heights do not say enough: a new odd block goes there.

### Vision modes

The mode is in the mod (`control/Vision`), which goes by it in everything it sends. Node only hears of it, in `hello` and as
the event `vision`, and can ask for one thing: `sight`, for the web page. See-all needs the owner's own Enter key in the chat
screen, because the game runs commands from clicked chat and from dialogs too, and a line that a click wrote there does not count
(`ChatScreenMixin`). Never add a message that switches it on.

- Messages keep their order: all before a `vision` event is of the old mode. `ClientBody` gives up the questions that are
  still open, so that no late answer crosses over, and changes `memory`. `sees_all` says which mode it is.
- `TaskRunner` ends the task and forgets it. That is no stop.
- `minds.js`: the conversation, goal, timers and what a stop cut off are in a `Mind`, one for sight and a new one for each see-all.
  `ClientAgent` has them as its fields (see the end of the file), and finds the mind through the period the asking code was
  begun in. So code that finishes after a switch still writes to its own mind, and that of a see-all that is over takes
  nothing. New state that the brain learns from goes there too, never on the agent.
- See-all writes only to `bots/<name>/see_all/`, which is deleted when it ends, by the next start if the process was not there.
  While it is on, `console` goes to `output.log` in there, prompts are not logged, and what the bot says goes neither to the firehose nor
  to the game's log. Sessions leave the folder out. A restart in see-all takes it up again.
- Orders for creatures hold in see-all too, but for those a player could see: one behind blocks is left out until it comes out or hits.
  Orders written in see-all end with it, and its meetings are written in its folder.
- `OutsideAgents` tells each driver of a switch before anything else, and replaces an answer that was begun in the other mode.
  `told_places.js` keeps hashes of the places and ids they were given in see-all, and in sight a task that names one, or a
  place within 3 blocks, is refused until it was seen. Places that sight knew or that the agent itself named are left out, and what sight
  knew around a place is kept too, since the memory of sight does not outlast Node. An old look counts only while the same
  block is there. Visits to a server count as one world there.
  Loading a session never takes these refusals back. An agent can still put its knowledge in words, which nothing can stop.
- Skills are the same in both. They ask for less than everything: `view(range, types, open)` for the nearest 24 of some types, `blocksAt`,
  and `learnRegion`, a box in the direction of a goal, for the planner. In see-all they do not turn the head to search.
  For the nearest of a type, `travelTo` takes `BY_TYPE`: when no way is known 10 blocks to the sides it asks for 24, and then
  gives up without walking about. A place that somebody named gets the long search.
  The mod spreads each question over ticks, at most 4 ms in each.

### Outside agents

- The agent's app starts `mcp.js`, an MCP server on stdio, which all of Claude Code, Claude Desktop and Codex support. It
  passes calls on to the running agent process and decides nothing, so it also works, and says what is missing, when
  mindcraft is not running.
- `tools.js` has the tools: one per entry in `TASKS`, made from the description and params there, and `status`, `inventory`,
  `view`, `wait`, `stop`, `resume`. `outside_agents.js` carries them out, on the same `ClientBody` as the brain, so they get
  only what passed the mod's sight filter.
- A call that starts a task answers after 20 seconds at most. The task goes on, and `wait` gives its result.
- Results begin with a plain word: DONE, FAILED, STILL RUNNING, STOPPED, ENDED, REFUSED. Text from the game follows in
  `<game_data>`, because other players can write some of it.

One driver has the body at a time:

| Situation | What happens |
| --- | --- |
| The brain acts on `/bot` while an outside agent has the body | The brain takes over. The agent's task ends, and it is told why |
| `/bot` is only answered in words | The outside agent plays on |
| An outside agent starts a task while the brain has the body (its turn or goal is not over) | Refused, with who is playing |
| A second outside agent starts a task while the first has the body | Refused |
| The owner's input, `/bot stop`, the stop key, or `!stop` on the web page | Stops whoever plays, gives the owner the controls, and holds for every driver in any state: idle, dead, stopped already, not connected to the game. Outside agents are refused until `resume` or `/bot resume`, the brain until it is asked for something |
| `/bot resume` | Goes to the driver stopped last. Its task starts again. If that is an outside agent and the brain plays, it stays stopped and the owner is told |
| The agent process restarts, by a crash or from the web page | Whoever was stopped stays so (`bots/<name>/stopped.json`). A file that cannot be read counts as a stop. Starting `main.js` again forgets it |
| The model uses `!stop` | It ends only what it does itself. It cannot stop an outside agent |
| `/bot <message>` after an outside agent was stopped | Is for the brain. The outside agent stays stopped |
| An outside agent is quiet for 30 seconds, calls `stop`, has its call cancelled, or its app closes | The owner has control. Except for the quiet, its task ends |

Nothing can tell whether the owner really told an agent to call `resume`. The tool and every refusal say when it may, and
that is all that holds it back.

### The mod, `client-mod/`

| Part | Role |
| --- | --- |
| `MindcraftClient` | Who has control, requests from Node, `/bot`, the label |
| `input/InputOut` | The only code that acts: hands key, button and mouse-move events to the game's own handlers |
| `control/Guard` | For each physical event: let it pass, swallow it, or stop the bot. An event is physical unless `InputOut` is sending |
| `motor/` | Per tick makes the held keys match what was asked; per frame moves the mouse along `AimCurve`, or along `LookRound` while it looks around and comes to rest from that. Follows a creature by the middle part of its body (`MiddlePart`, over what is in the way by `Heights`), clicks when it is under the crosshair and the weapon is charged, and lets go of a bow when the arrow would hit (`Flight`). Neither goes off when something to spare is in the way, or was a moment ago (`Spared`). `BowInHand`: when to change the slot, so that a drawn bow does not go off because a button came up |
| `reader/` | `Reader`: the player's own state. `Sight`: what a ray from the eye reaches inside the field of view. `Seen`: looks along each tick, for 2 ms, and sends the blocks that are new, changed or not sent for 8 s. `Wanted`: where the blocks that are looked for could be, to aim rays there first; only what those rays reach is told. `Looks`: what one sees of a creature, such as whether it is tame, angry or draws a bow. A name goes along only when the game shows it. Of others comes just `named`, for sparing them: do not tell the model. `Hurt`: from where the player was hurt, and by whom if that is in view. `Tags`: the name tags and signs in the air on the screen. It asks the game's own renderer which it draws, so the game's rules for sneaking, teams, distance and F1 are not copied. `Hands`: what the crosshair is on, where to aim at a block, how fast each tool breaks it |
| `control/Vision` | The vision mode, and whether the owner typed the command for it |
| `reader/Everything` | For see-all: the nearest blocks of each type, a box of blocks, and all entities, read from the loaded chunks |
| `screen/` | `Screens`: which open screen is the bot's own, clicks in it, and closing it without a loss. `ScreenReader`: what it shows. `CursorPath`: the way of the cursor |
| `link/Link` | Connects, retries every 2 s, and drops a connection that is silent for 5 s |
| `buildSrc/` | `checkInputOnly`: reads the compiled mod and allows only members listed in `input-only-allowed.txt`. `checkInputOnlyCatches` runs it on `src/violations/`, which must all be caught |
| `src/dev/` | A second mod for the tests in `tests/client/`: plays the owner, runs commands in the test world, watches the head move, and lets the game run without a window. Not in the jar |

- While the bot has control, `MinecraftMixin` tells the game its window is active, or it would pause and ignore the mouse
  in the background. `Guard` reads the real focus.
- Node gets the player's state every tick, and the world only on request: `view` (a grid of rays over the view),
  `blocks` (which of these positions are seen), and `dig` and `part` about one seen block. All answer from `Sight`, as does
  `target` in the state, so nothing else leaves the client in sight mode. In see-all `Everything` answers, and `region` is there too.
- A screen is the bot's own only when it opened just after the bot asked for one. Any other makes the bot wait. When the
  owner takes over, `Screens.leave` closes the bot's screen in the same tick. The server gives back what is on the cursor
  and in the crafting grid, and drops what has no room, so that is clicked into a slot that takes it first; if there is
  none, the screen stays open and the owner is told.
- Where a slot is on the screen is found by asking the screen which slot is under a point, so GUI scale, window size and an
  open recipe book need no arithmetic of ours. Every click is made only while the cursor is over its slot.
- `Motor` decides each tick whether a mouse button may stay down, for Node would be late. Use is let go when the crosshair
  leaves the blocks it was asked for. Attack stays down over others, as a person holds it while turning to the next block.
  `AttackHold` lets go when one that is to stay has cracked for half its breaking time, or would break at once, and never
  begins a press on such a block or on a creature. In a fight it is up:
  a blow is a click of its own.
- `Leftovers` keeps letting go after the bot lost control, until the game shows every key up: it drops a release while it loads
  resource packs, and turns toggled keys on again when chat closes. What the owner presses is left alone.
- `AimCurve` rests once the view is on the target, and starts again only when it is nearly off it. How far that is comes from
  the `room` of `aim`: how far from the point still is on the thing.

## Tests

See [tests/README.md](../tests/README.md). `tests/unit/` needs nothing running. `tests/agent/` needs a live world, and
`tests/challenges/` a Paper server, and `tests/client/` a real
Minecraft client that it starts itself, without a window unless `CLIENT_TEST_WINDOW=1`. None of them calls an LLM.

Without a window the game runs as always, 60 frames and 20 ticks a second, and `src/dev/` leaves out only the drawing: `Drawing` decides
that for each frame, and has one drawn when a picture is asked for. What that changes: [tests/client/README.md](../tests/client/README.md).
