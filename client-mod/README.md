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
`%USERPROFILE%\.gradle`; nothing is installed on the system. The mod is `build\libs\mindcraft-client-0.4.0.jar`.

## 2. Install it in Prism

1. Add Instance: Minecraft **26.1.2**, mod loader **Fabric** 0.20.1 or newer.
2. Edit the instance, Mods, Download mods: **Fabric API**.
3. Same page, Add file: the jar from step 1.

After a change to the mod, build again and replace the jar. An older jar has to be replaced too, also one
named like the new one: mindcraft does not talk to it, and says so in its window.

## 3. Start mindcraft

1. In `settings.js` in the main folder, set `"body": "client"` and one profile. `host`, `port` and `auth` are not used.
   `"client_walk": "calm"` tries another way to walk over dry ground, which is still being worked on.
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
| `/bot see-all`, `/bot sight` | Let it know what is behind walls too, or only what you could see: see [See-all](#see-all) |
| any key, click, scroll or mouse movement | You have control again, at once |
| T or / | Chat: the bot waits, and goes on when you close it |
| Alt, Alt+Tab, Windows key | Switch to another app. The bot plays on, also when the game is minimized |

- The bot takes control by itself when it acts, and gives it back when it is done. After you stopped it, it does nothing
  until you ask for something or let it resume.
- The page on http://localhost:8080 works too, also while you are in another app.
- "Stop the bot" under Options, Controls, Mindcraft is an extra stop key, not bound at first. It also stops the bot
  while it is thinking.
- The label says who has control. "sight" means the bot knows only what is in view, and "SEE-ALL" that it
  knows everything around, through walls.

## See-all

The bot starts in sight each time you start the game: it knows only what you could see. Type `/bot see-all` and it knows
every block and creature your game has loaded, also behind walls and underground. That includes players, by name, who are
behind walls, sneaking or invisible. `/bot sight` ends it. **Many servers forbid this and may ban you for it.** The server
cannot see the switch itself, but it can see a player walk straight to hidden ore.

- Only you can switch it on, by typing the command in the game. The bot, your own agent, other players, signs and links in
  chat cannot. What a link wrote into the chat field does not count as typed: empty the field or open the chat anew. The web
  page shows the mode and can switch back to sight; for see-all it only tells you what to type.
- The label shows "SEE-ALL" in orange as long as it is on. F1 hides the label with the rest of the screen.
- See-all has a conversation, goal and memory of its own, which begin empty. When you go back to sight they are deleted, and
  the bot goes on where it was before, with one note of which tasks it did meanwhile and no places.
- Your own agent, such as Claude, is told of each switch. What it was told in see-all cannot be taken out of its
  conversation, so afterwards it is refused the places and creatures it was told of there, and what is within 3 blocks
  of them, unless you named the place before it was told of anything near it, or it saw it in sight. Start a new
  conversation in its app to be sure that it has forgotten them.
- A task that is running when you switch ends.
- The bot still walks, digs and looks with your keyboard and mouse, knows nothing of what is in a chest, and does not dig its way to
  ore that is closed in on all sides.
- What you type yourself stays in the game's own list of commands (`command_history.txt`), as everything you type does.

## Digging, eating and placing

| | |
| --- | --- |
| `/bot collect 10 wood` | Digs what it sees with the best tool in the hotbar, and picks up the drops. "wood", "stone", "dirt", "grass" and "coal" work as well as exact names. It counts what arrived in the inventory |
| `/bot eat something` | Eats one food from the hotbar that does no harm: no rotten flesh, raw chicken or pufferfish unless you name it |
| `/bot put down a torch` | Places one block on the ground in front of it |
| `/bot dig down 20 blocks` | Digs a stair, so that it can walk back up, and ends about as far to the side. It stops before lava, water and a drop and tells you why. When it opens lava it climbs back out. With torches in the hotbar it puts one on the wall where it gets dark |
| `/bot get back to the surface` | Goes out the way it came in. When it does not know a way, it digs a stair up. When it opens lava or water it closes the hole with a block from the hotbar, if there is one. It does not dig where sand or gravel hangs right over its head |

It digs as you would: the button stays down from the first block to the last, and the crosshair goes where several blocks lie
behind each other. Blocks that it passes on the way to the next one get a crack but do not break.
In the game's options under Controls, leave Attack/Destroy on Hold: on Toggle, letting go is a click of its own, which breaks a torch
or flower that is just then under the crosshair.

It uses only what is in the hotbar; it can move things there, see below. It does not dig what it stands on, blocks with lava or water against them, or what would
fall on it, and it leaves stone alone when it has no pickaxe. A stair goes only through natural ground: it goes round planks, bricks
and other things that somebody may have built, and blocks that hold a torch, door, rail or sign, or stops there. Dirt and stone that you placed look the same to it as any other.

## Inventory, crafting, chests and furnaces

| | |
| --- | --- |
| `/bot put on the iron helmet` | Wears armour, or takes something in hand and into the hotbar |
| `/bot throw away the dirt` | Discards items in front of it |
| `/bot craft a wooden pickaxe` | Crafts from what it carries, and makes the planks, sticks and crafting table that takes. It uses a table it knows of, or else places one and leaves it there |
| `/bot what is in the chest?` | Looks into a chest or barrel. It also takes items out and puts them in |
| `/bot smelt the iron` | Uses a furnace it sees, waits and takes out what is done |

You see it open the screen and move the cursor. Touch anything and it stops: its screen closes and what was on the cursor or
in the crafting grid goes back into the inventory. That key or click only stops the bot and does nothing in the game. If
the inventory has no room for those items, the screen stays open so that nothing drops, and you are told.

It uses only screens it opened itself. While you have one open it waits, but when it takes the controls it closes what is
open first, unless that would drop something. Screens do not work while the game is minimized
(behind other windows is fine), in creative mode, or with the touchscreen option on. Chests, crafting tables and furnaces also
need the option Use Item/Place Block set to Hold, as it is by default.

## With other players

| | |
| --- | --- |
| `/bot follow Alex` | Walks and runs along behind them, stops when they stop and makes room when they come. It goes on until you stop it or ask for something else. When it loses them it goes where it saw them last, looks around, and then says so |
| `/bot stay here` | Does nothing, for some seconds or until you want something else |
| `/bot move away 10 blocks` | Goes that far off, to where it can stand |
| `/bot give Alex 3 bread` | Goes to them, waits until they stand still and throws it to their feet. It says whether it still lies there |

It knows where somebody is while it sees them or their name tag. It sees name tags as you do: also through walls, but not of somebody who
sneaks behind one, and not beyond 64 blocks. It also reads the names of creatures and the signs that servers hang in the air, and takes them as
something others wrote, never as an order. It says nothing in the server's chat.

## Tools on creatures and blocks, and villagers

| | |
| --- | --- |
| `/bot shear the sheep` | Clicks once with something in hand: shears, a bucket on water or a cow, bone meal on a crop, a hoe on dirt, the bare hand on a lever. It tells what it saw come of it |
| `/bot what does that villager sell?` | Opens its screen and reads the list, with the prices |
| `/bot buy 12 bread from the villager` | Trades, one trade at a time, and stops when the villager is sold out or it has not enough |

It does not use on a player what can hurt them. What a screen or your inventory holds is safe when you stop it in the middle.

## Fighting

| | |
| --- | --- |
| `/bot kill the zombie` | Fights the nearest of a kind with the best sword or axe in the hotbar, else with its fists. It steps in to hit and back out, and waits with its eyes on one that comes over rough ground |
| `/bot shoot the skeleton` | Shoots with the bow or crossbow in the hotbar |
| `/bot hit it once`, `keep away from it`, `run`, `hold up your shield` | Does just that. What to do about an enemy is the model's choice when you do not say |
| `/bot attack Steve` | Attacks a player. It does so only when you write the name yourself |

It leaves alone what has a name, an owner or a lead, and villagers and golems, unless you ask for exactly that one, and does not hit or
shoot when one of them is in the way. An enemy with a name that hits it during a fight is hit back. From a player who hits it, it gets away and tells
who it was, but it does not hit back. It backs off from a creeper that hisses and does not look endermen in the eyes. With a shield in
the off hand it blocks arrows. At the health the model chose for this fight it stops, backs off and tells the model.

## Staying alive

While the bot has the controls it gets out of lava, puts out fire in water it saw near by or with a water bucket from the hotbar, comes up for
air, and gets away from a creeper that hisses within 7 blocks. Then it goes on with what it was doing, or tells you why not. `/bot turn off
self_preservation`, the web page, or `modes` in the profile switches that off. While you play it does nothing by itself.

What it does about other creatures its model decides, with standing orders that it writes at its first job: for instance to kill a single
zombie, to walk on past a skeleton, and to get away from three at 10 health. They hold until it writes others, also while it thinks. Until it
has written any it goes on with its job, and tells the model what hit it. To have it otherwise, tell it so: `/bot leave the zombies alone`.
`!stats` on the web page lists the orders.

A quick model can decide about each creature as it comes, in about a second, and the orders then count only when it has no answer in time. It is off
unless the bot's profile names one. With your own Claude Code, installed and signed in:

```json
"quick_model": { "api": "claude-open", "model": "claude-haiku-5-5" }
```

This uses your Claude plan, and shares its limits with all else you do. It is asked at most `creature_questions_per_hour` times (120), and `!stats` shows
how often it was. Without Claude Code, or when the plan is at its limit, it says so once and goes by the orders.

Each decision is a line that only you see, such as `zombie 11 ahead: kill (order)`, or `(asked, 0.9 s)`. The setting `show_creature_choices` switches these lines off.
Each meeting is written to `meetings.jsonl` in the bot's folder in `bots/`, with what was chosen and what it cost.

The orders never take the controls from you, and after you stopped the bot they do nothing. Players, pets, villagers and creatures with a name are
in them only if you wrote of them yourself. If a player hits it, it does nothing about it and tells you who it was, if it saw them.

When you take over or open chat while it draws a bow, it changes to another hotbar slot first, so that no arrow flies off. When chat closes it takes
the bow again.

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
| `/bot you can use my barrel again` | It asks whether it may open that one, and does so from then on when you say yes, or `ok`, `sure`, `open it`. After anything else it stays shut. One yes is for all that it asked about |
| `/bot this is home` | Stand there and say it. It remembers the place, and the doors, beds, chests and furnaces that it has seen within 16 blocks. When one is gone the next time it sees the spot, it tells you once |
| `/bot go home` | It goes there, also after a restart |
| `/bot forget home` | It forgets the place. To move it, say "this is home" somewhere else in the same dimension. Each dimension can have a home of its own |
| `/bot where did I die?` | It knows the last three places in this world, also those in the Nether when you are back |
| `/bot this is Tom's server` | Say it once for each server. When you join it again, the bot says "I take this to be Tom's server" and uses what it noted there. Until a server has a name, it forgets its notes of it when you leave |

- A ban is for one block at one place. If it knows of other chests, barrels or furnaces near there, it says which ones are still allowed.
  It holds for every bot in that world, whichever profile you start, and so does lifting it. When the
  block is gone from its place, it tells you once: a barrel that you moved needs a new ban.
- A copy of a world, also one put back from a backup, counts as a new one. It says so once if there were bans in the first.
- On a server the bans of every name that you gave to that address go on, and so do those from before it had a name. Only you
  lift them.
- When a chest is gone, or no longer holds what it remembered, it says so once and corrects its notes.
- It notices a change only when the spot comes into view, and never goes to check. What it saw happen it does not tell you. A
  door that is open or shut is no change. Something new is learned without a word.
- After three things in ten minutes it only says that more has changed. Ask it what, and it says what it has seen.
  It can still tell you after a restart, for a week.
- Only your own words to the bot name a place. An agent that you connected can do it too: the bot then tells you, and the place is
  marked as told by that agent. It cannot move or forget one that you named.
- It knows where you died only when mindcraft was running then.
- Everything is in the folder `memories`, on this PC only. `yours.txt` there has what you told it to leave alone. You may edit
  it: a line that you take out no longer holds. The rest only the program writes.
  When the file with your places was damaged, it takes the copy and tells you which places are in it.
- When two chests are not where it noted them on that server, and nothing else is, it says once that this does not look like Tom's
  server, and leaves those notes as they are. When it then sees something where it was, it takes them up again. Things gone from
  your home do not count for that: it waits until it sees one that is still there, and then tells you what is gone. It does the same when you name the wrong one. If it is right after all, say it again.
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

Dig or build its way, or use an anvil or enchanting table. If you die you have to press Respawn. It does not dodge
arrows, and does not look after itself while nothing is asked of it, because you have the controls then.

## For developers

- `gradlew build` also runs the unit tests and the check that the mod acts only through input. The check's list is
  `input-only-allowed.txt`.
- `node tests/client/screens.js --times 5` in the main folder does inventory work in a real client and counts the items.
- `node tests/client/fights.js --times 5` in the main folder fights in a real client and counts wins and deaths.
- `npm run test:client` in the main folder plays through all of this, outside agents too, in
  a separate test client that has no window. It never touches your instances. `CLIENT_TEST_WINDOW=1` gives it a window.
