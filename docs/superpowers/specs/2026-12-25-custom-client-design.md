# Custom client design

Date: 2026-12-25. Status: approved by the owner on 2026-12-25.
Items marked **(my call)** were chosen by the bot, not the owner.
Changed by the owner the same day: the bot takes control by itself when it acts, the in-game command is `/bot`, and
outside agents get their own milestone. See-all is switched on only by typing in the game, see "Vision".

## Intent

mindcraft lets an LLM play Minecraft through mineflayer, a fake client that talks to the server directly. We want the
LLM to play through the owner's own, real Minecraft client instead, using only what a person has: a keyboard and a
mouse. It should look like a person playing, and by default know only what a person could see.

## Goals

1. A mod for the owner's Minecraft client that acts **only** through keyboard and mouse input, and can read any state
   the client has.
2. Two vision modes: **sight** (ray traced, only what is in view) and **see-all** (everything loaded, through walls).
   The LLM acts from sight unless the owner chooses see-all.
3. Keep mindcraft's existing systems above the body: models, profiles, prompts, memory, commands, goals, the
   MindServer and its web page.
4. Keep the repeated-practice training loop (parkour and other courses) and use it to improve the new movement.

## Non-goals

- Several bots at once. One bot, in the owner's client.
- Merging into upstream mindcraft.
- Training a neural network or fine-tuning the LLM.
- Defeating anti-cheat, or hiding from a server's rules. The owner decides where it is allowed to run.
- Building on, or changing, the owner's fabric-controllerMCP project. It has a different purpose.

## What would make this a failure

- Any action that does not go through input: sending packets, setting position, velocity or view angles directly,
  calling interaction methods, or `/tp` and `/setblock` shortcuts.
- Hidden information leaking into sight mode, for instance the pathfinder heading for ore nobody has seen.
- The owner being unable to take control back instantly.
- The bot speaking publicly as the owner when the owner did not ask it to.

## Today

- `initBot` in `src/utils/mcdata.js` is the only place an agent's bot is created, but there is no layer between the
  agent and mineflayer. `src/agent/library/skills.js` (about 7,000 lines) touches `bot` over 1,200 times;
  `reflexes.js`, `modes.js`, `agent.js` and `combat.js` touch it about 300 times between them.
- `tests/challenges` holds the training loop: coding agents edit copies of the code, a runner scores them on courses
  such as `parkour` on a Paper server controlled through RCON, and the best is kept. No LLM plays during it.

## Approaches

| Approach | For | Against |
| --- | --- | --- |
| **Rebuild skills one by one on a new body layer (chosen by the owner)** | Real input and sight rules built in | Slowest |
| Make the mod imitate mineflayer's API | Old skills run sooner | They expect instant turns and full world knowledge |
| Use Baritone for movement | Strong walking and mining at once | Plans with unseen blocks; its turning is not mouse input |

## Design

```
MindServer + web page
        |
Agent process (Node): LLM, memory, commands
        |
   skills (new, one at a time)  --- pathfinder over the known world
        |
   Body: read(), act()
        |  WebSocket on 127.0.0.1, with a token
Mod in the owner's client (Java, Fabric)
   reader -> vision filter -> Node
   motor  -> keyboard and mouse events
```

### The mod

- A new Fabric client mod **(my call: Fabric rather than injection, since it is the supported way to load code)** in
  `client-mod/` in the mindcraft-plus repository, for Minecraft 26.1.2 (the owner's choice).
  One version to begin with.
- **Reader:** the player's state, inventory, open screen, blocks, entities, chat, HUD and sounds.
- **Motor:** runs in the client each tick and frame. It takes small intents from Node, such as "aim at this point",
  "hold forward and sprint", "press attack until told to stop", "click this slot", "type this", and turns them into key
  events, mouse movement, buttons and scrolling that enter the game's normal input handling. Aiming moves the mouse along a
  smooth curve with a limited, varied speed; it never sets the angle. Inventories are used by opening them and moving
  the cursor to slots. This timing lives in the mod so it does not depend on the socket's speed **(my call)**.
- The boundary is testable: one module emits input, and an automated check fails the build if other mod code uses
  packet sending, interaction, movement or rotation setters.

### Control hand-over

- The bot takes control by itself when it starts an action. No key is needed to give it control.
- Any physical key press, click or mouse movement while the game window is focused takes control back at once, releases
  every key the bot held, and interrupts the current action. The bot then stays stopped until a new request or
  `/bot resume`, which restarts that action from where the world now stands, so it does not fight the owner for control.
  An optional hotkey stops it too.
- Exceptions, which leave the bot playing:
  - Opening chat or the command line. While that screen is open the bot releases its keys and waits, then carries on when
    it closes.
  - Switching to another app and back: Alt, Tab after Alt, the Windows key, losing or regaining focus, and the events a
    focus change itself causes. Any other input after coming back stops the bot as usual.
- A small on-screen label shows whether the bot has control and which vision mode is on.
- If the connection to Node drops, the mod releases all keys and returns control.
- The bot keeps playing while the game window is unfocused, so the owner can use other apps **(my call; to be proven
  in milestone 1)**. The mod may keep the game from pausing for this. If it is unreliable, the bot plays only while the
  game is focused, and the rest of the design stands.

### Talking to it

- `/bot <message>` talks to the bot, `/bot stop` stops it and `/bot resume` lets it carry on. It is a client-side command
  that never reaches the server. The web page works too.
- Replies appear only on the owner's screen. The bot writes in public chat only when the owner asks it to
  **(my call, because it speaks as the owner)**. Other players' chat is information, never instructions.

### Vision

The mod filters what leaves the reader, so nothing on the Node side can see past the mode.

- **Sight:** a block is seen when it is inside the current field of view and render distance and a ray from the eye
  reaches some part of it, passing through see-through blocks. Entities need a ray to some part of their body. Seen
  blocks go into a **memory** with the time seen; that memory may be wrong if the world changed. The pathfinder,
  skills, commands and prompts use only current sight and memory. Unknown space counts as unknown, never as air.
  The player's own state, inventory, HUD, chat and coordinates are always available. Sounds give what the game's
  subtitles would: a name and rough direction, never a position **(my call)**.
- **See-all:** every block and entity in the chunks the client has loaded. It cannot see further than that, and some
  servers send fake ores.
- Only the owner can switch. The LLM has no command for it. Actions are input-only in both.
  Changed on 2026-12-25 from "by hotkey or web page": see-all is switched **on** only by typing `/bot see-all` in the game.
  Whatever the web page does goes through Node, so a click there proves nothing: any program on this PC that reaches the page or
  has the token could do the same. The page shows the mode, says what to type, and can switch back to sight, which
  needs no proof. Node has no message that switches see-all on.
  See-all has its own conversation, goal and world memory, started when it is switched on. Switching back restores the
  sight ones as they were, with a note of what the bot did but no locations, so nothing leaks **(my call)**.
- Screenshots of the actual game view are available to vision models.

### Agent side

- `src/body/` holds the interface and the mod connection. New skills live beside the old ones in their own folder and
  use only the body, never `bot`. Agent code that needs the bot's state goes through the body too.
- A `body` setting chooses `client` or `mineflayer`. mineflayer remains until the last milestone. With `client`, only
  commands whose skills are rebuilt are offered to the LLM. Command names and parameters stay the same.
- A new pathfinder plans over the known world and explores when the way is unknown. The planner's algorithm is left to
  the builder.
- Modes and reflexes (self-defence, lava, unstuck) are rebuilt with the skill group they belong to. `!newAction`
  (model-written code) stays off with `client` until the last milestone.

### Drivers

- Two ways to drive the same body, both kept: the built-in LLM agent, which answers `/bot` in the game, and any outside
  agent, such as Claude, through a local MCP server.
- The code that runs actions knows neither of them. It takes a task such as "walk to this", gets control, runs the skill,
  and reports the result.
- Outside agents get task-level tools built on the same skills (walk to, look at, later collect and craft), plus reading
  the world, status, progress and stop. They do not get raw key or mouse tools.
- The vision mode applies to them equally and is enforced before data reaches them. Only the owner can switch to
  see-all; there is no tool for it.
- One driver at a time. Physical input from the owner stops either one.
- Agents on this PC only. Access from other devices is a later step that needs its own security design.

### Training loop

- Reuse the course definitions, scoring, forks and reports in `tests/challenges`. Add a runner that drives a real
  client through a course.
- It runs a second, offline copy of the game with its own game folder, on a local Paper server, so the owner's game
  and worlds are never touched. One course at a time at first.
- Candidates can change skill code and motor settings such as jump timing. Same rule as today: a change is better only
  over repeated runs, and never with a special case for a course.
- Runs are started by the owner's request, not on a schedule.

## Milestones

Each is its own plan and pull request or small group of them, and is shown working in a real client.

1. **Take over.** Mod loads, connects, hands control over and back, looks round smoothly, walks to a visible spot in
   the open, answers `/bot` messages. Also proves input while unfocused and the input-only check.
2. **Outside agents.** The local MCP server and its task-level tools, one driver at a time. Test: an outside agent looks
   and walks through it, the owner's input stops it, and it is never given anything the vision mode hides.
3. **Two views.** Sight, memory and see-all. Test: ore behind a wall is absent from everything sent in sight mode and
   present in see-all.
4. **Movement and training.** Pathfinder over known world, jumping, swimming, doors. The runner works and the `parkour`
   course is completed in at least 8 of 10 runs, with a time limit suited to human-like turning **(my call)**; the
   loop then improves it.
5. **Hands.** Mining, placing, inventory, crafting, smelting, containers, eating. Test: from nothing to a stone
   pickaxe in a new survival world, in sight mode, on peaceful: first by scripted commands, then with the LLM
   deciding **(my call)**.
6. **Fighting and staying alive.** Combat, shield, bow, reflexes, sleeping.
7. **Finish.** Remaining commands, then remove mineflayer from the agent once every command is rebuilt or the owner
   agrees to drop it.

## Constraints

- Windows 11 first; the owner's PC. Node 22 or 24, and the Java the chosen Minecraft version needs.
- The socket listens on localhost only and requires a token.
- Changes to shared files stay small so upstream's LLM-side updates can still be merged. Upstream's skill and
  pathfinder updates will stop being useful to us over time; that is accepted.

## Left to the builder

Message format, ray-casting method and its speed limits, aim curve, path algorithm, folder details, mod libraries.
