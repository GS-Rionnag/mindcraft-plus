# Mindcraft client mod

Lets mindcraft play through your own Minecraft client, with your keyboard and mouse. For Minecraft 26.1.2 with Fabric.
So far it can look around, find its way to things it sees or has seen, dig and collect blocks, eat, place blocks, and talk
with you (milestones 1 and 2, and parts of 4 and 5, of [the design](../docs/superpowers/specs/2026-12-25-custom-client-design.md)). You talk to it with `/bot`
in the game, or to your own agent, such as Claude or Codex, which then plays: see
[Playing with your own agent](#playing-with-your-own-agent).

The bot plays as your account. Use it only where the server allows that.

## 1. Build the mod

In PowerShell, in this folder:

```powershell
.\gradlew.bat build
```

This needs any Java 17 or newer. The first time it downloads Gradle, Minecraft and a Java 25 for itself into
`%USERPROFILE%\.gradle`; nothing is installed on the system. The mod is `build\libs\mindcraft-client-0.3.0.jar`.

## 2. Install it in Prism

1. Add Instance: Minecraft **26.1.2**, mod loader **Fabric** 0.20.1 or newer.
2. Edit the instance, Mods, Download mods: **Fabric API**.
3. Same page, Add file: the jar from step 1.

After a change to the mod, build again and replace the jar. An older jar has to be replaced too, also one
named 0.3.0 from before the bot looked around in one movement: mindcraft does not talk to it, and says so in its window.

## 3. Start mindcraft

1. In `settings.js` in the main folder, set `"body": "client"` and one profile. `host`, `port` and `auth` are not used.
2. Run `npm install` once, then `node main.js`.
3. Start the instance and join a world, in either order. When they have found each other a label appears at the top left.

The first start of mindcraft makes `%USERPROFILE%\.mindcraft-plus\client.json`, with the port and a secret token. The mod
reads the same file, so there is nothing to copy. Do not share it.

## Playing with your own agent

Connect the app once, with the full path to `src\body\mcp.js` in your mindcraft folder. The examples use
`C:\path\to\mindcraft-plus`. Then start mindcraft and the game as above, and ask your agent in its own app: "walk to that
tree".

**Claude Code**, in a terminal, then start a new session:

```powershell
claude mcp add --scope user minecraft -- node "C:\path\to\mindcraft-plus\src\body\mcp.js"
```

**Codex**, in a terminal, then start a new session:

```powershell
codex mcp add minecraft -- node "C:\path\to\mindcraft-plus\src\body\mcp.js"
```

**Claude Desktop**: Settings, Developer, Edit Config. Add this to the file, with doubled backslashes, then quit Claude
completely and start it again:

```json
{
  "mcpServers": {
    "minecraft": {
      "command": "node",
      "args": ["C:\\path\\to\\mindcraft-plus\\src\\body\\mcp.js"]
    }
  }
}
```

Any other app that can start a local (stdio) MCP server works the same way: command `node`, argument that path.

- **Without a model of its own:** to use only your agent, set `"profiles": ["./profiles/outside_agents.json"]` in
  `settings.js`. No API key or sign-in is needed, and `/bot <message>` answers that there is no model.
- **Stopping it** works as with the bot: touch the keyboard or mouse, or type `/bot stop`. Your agent is told that you
  stopped it and that it must not go on by itself. Tell it to carry on, or type `/bot resume`. A `/bot` message does not
  let it go on.
- **One plays at a time**, and the label says who. If you ask for something with `/bot` while your agent plays, the bot
  takes over as soon as it acts, and your agent is told. If your agent wants to act while the bot is busy with your
  request or a goal, it is refused until the bot is done or you type `/bot stop`.
- Your agent keeps the controls for 30 seconds after its last action, because it thinks in between. They come back
  sooner when it says it is done, or when you close its app.
- Only programs on this PC that can read your `client.json` can connect.

## Playing

| | |
| --- | --- |
| `/bot walk to that tree` | Talk to the bot. Only you see this and the answers; the server gets neither |
| `/bot stop` | Stop it |
| `/bot resume` | Let it carry on with what it was doing |
| any key, click, scroll or mouse movement | You have control again, at once |
| T or / | Chat: the bot waits, and goes on when you close it |
| Alt, Alt+Tab, Windows key | Switch to another app. The bot plays on, also when the game is minimized |

- The bot takes control by itself when it acts, and gives it back when it is done. After you stopped it, it does nothing
  until you ask for something or let it resume.
- The page on http://localhost:8080 works too, also while you are in another app.
- "Stop the bot" under Options, Controls, Mindcraft is an extra stop key, not bound at first. It also stops the bot
  while it is thinking.
- The label says who has control. "sight" means the bot knows only what is in view.

## Digging, eating and placing

| | |
| --- | --- |
| `/bot collect 10 wood` | Digs what it sees with the best tool in the hotbar, and picks up the drops. "wood", "stone", "dirt", "grass" and "coal" work as well as exact names. It counts what arrived in the inventory |
| `/bot eat something` | Eats one food from the hotbar that does no harm: no rotten flesh, raw chicken or pufferfish unless you name it |
| `/bot put down a torch` | Places one block on the ground in front of it |

It uses only what is in the hotbar; it can move things there, see below. It does not dig what it stands on, blocks with lava or water against them, or what would
fall on it, and it leaves stone alone when it has no pickaxe.

## Inventory, crafting, chests and furnaces

| | |
| --- | --- |
| `/bot put on the iron helmet` | Wears armour, or takes something in hand and into the hotbar |
| `/bot throw away the dirt` | Discards items in front of it |
| `/bot craft a wooden pickaxe` | Crafts from what it carries, at a crafting table it sees if the recipe needs one |
| `/bot what is in the chest?` | Looks into a chest or barrel. It also takes items out and puts them in |
| `/bot smelt the iron` | Uses a furnace it sees, waits and takes out what is done |

You see it open the screen and move the cursor. Touch anything and it stops: its screen closes and what was on the cursor or
in the crafting grid goes back into the inventory. That key or click only stops the bot and does nothing in the game. If
the inventory has no room for those items, the screen stays open so that nothing drops, and you are told.

It uses only screens it opened itself. While you have one open it waits, but when it takes the controls it closes what is
open first, unless that would drop something. Screens do not work while the game is minimized
(behind other windows is fine), in creative mode, or with the touchscreen option on. Chests, crafting tables and furnaces also
need the option Use Item/Place Block set to Hold, as it is by default.

## Getting around

It goes to things in view and to things it saw earlier, and finds a way over what it has seen: around walls, up and down
blocks, over gaps, through water, up ladders and through wooden doors. Where it has not been it looks for a way as it goes.
What is behind something it has not seen, and it does not pretend to know. When it cannot get somewhere it says why.

It turns back for air while it still has enough, and does not stay in deep water: it swims to land when some is near, and
stays afloat otherwise. With nothing left to do there it keeps the controls so that you do not drown, and the label says
"Keeping you afloat". Any key or mouse movement gives them to you as always, and **you sink then**, since it lets go of every key.
Under water with no way up it says so and goes on trying to rise. It does not dig itself out.

It remembers the blocks it saw until mindcraft is closed, for each world and dimension by itself. On a server it forgets them when you
leave and come back, because it cannot tell whether that is the same world.

## What it remembers for good

| | |
| --- | --- |
| `/bot get me iron` | It looks into chests until it finds some, and remembers what was in each. The next time, also after a restart, it goes straight to the right one |
| `/bot where did we have coal?` | It answers from memory, without moving |
| `/bot never take from my barrel` | That barrel stays shut, whoever asks, and it is not dug either. It reads your words back to you with the place, so check that it is the right one |
| `/bot you can use my barrel again` | It asks whether it may open that one, and does so from then on when you say yes |
| `/bot this is home` | Stand there and say it. It remembers the place, and the doors, beds, chests and furnaces that it has seen within 16 blocks. When one is gone the next time it sees the spot, it tells you once |
| `/bot go home` | It goes there, also after a restart |
| `/bot forget home` | It forgets the place. To move it, say "this is home" somewhere else |
| `/bot where did I die?` | It knows the last three places in this world, also those in the Nether when you are back |
| `/bot this is Tom's server` | Say it once for each server. When you join it again, the bot says "I take this to be Tom's server" and uses what it noted there. Until a server has a name, it forgets its notes of it when you leave |

- A ban is for one block at one place. If it saw others of the kind near there, it says which ones are still allowed. When the
  block is gone from its place, it tells you once: a barrel that you moved needs a new ban.
- A copy of a world, also one put back from a backup, counts as a new one. It says so once if there were bans in the first.
- On a server the bans of every name that you gave to that address go on, and so do those from before it had a name. Only you
  lift them.
- When a chest is gone, or no longer holds what it remembered, it says so once and corrects its notes.
- It notices a change only when the spot comes into view, and never goes to check. What it saw happen it does not tell you. A
  door that is open or shut is no change. Something new is learned without a word.
- After three things in ten minutes it only says that more has changed. Ask it what, and it says what it has seen.
- Only your own words to the bot name a place. An agent that you connected can do it too: the bot then tells you, and the place is
  marked as told by that agent. It cannot move or forget one that you named.
- It knows where you died only when mindcraft was running then.
- Everything is in the folder `memories`, on this PC only. `yours.txt` there has what you told it to leave alone. You may edit
  it: a line that you take out no longer holds. The rest only the program writes.
- When two chests are not where it noted them on that server, and none is, it says once that this does not look like Tom's
  server, and leaves those notes as they are. It does the same when you name the wrong one. If it is right after all, say it again.
- The address of a server is not kept and does not leave the game. The mod makes a mark from it with a random key, which is in
  `mindcraft-client.key` beside the game's `options.txt`. Do not give that file away. Without it you have to name your servers
  again. Give a server a name, not its address.
- It cannot see what you do in a chest yourself. If you were at one, it says that its note may be old.

## How it looks around

When it does not see what it looks for, it turns its head round in one movement, and as soon as the thing comes into view the
head slows down and rests with it well on the screen. The crosshair goes onto it only when you ask to look at exactly that
thing, or when it digs or clicks it. How quick its eyes and hands are is in `human_limits.json` in the main folder: the reaction time, how
fast the head turns, how much that varies, how long it takes to speed up and to come to rest, and how far from the middle of
the screen a thing may stay. Each number is explained at the
top of that file. Change one and save: it holds from the next look on, with nothing to restart. If something in the file is
wrong, mindcraft says what in its window and goes on with the numbers from before.

## What it cannot do yet

Dig or build its way, use an anvil, enchanting table or villager, or fight. If you die you have to press Respawn. It does not defend itself.

## For developers

- `gradlew build` also runs the unit tests and the check that the mod acts only through input. The check's list is
  `input-only-allowed.txt`.
- `node tests/client/screens.js --times 5` in the main folder does inventory work in a real client and counts the items.
- `npm run test:client` in the main folder plays through all of this, outside agents too, in
  a separate test client that has no window. It never touches your instances. `CLIENT_TEST_WINDOW=1` gives it a window.
