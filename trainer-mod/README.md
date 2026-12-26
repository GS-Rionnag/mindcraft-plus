# Trainer mod

Records how a person plays Minecraft 26.1.2 through a small task, so that it can be studied how people move, look and use
their hands. It only reads. It presses no key, moves nothing, changes nothing in the game and has no network. It runs alone or
beside [client-mod](../client-mod/README.md), and then marks what the bot did and what the person did.

## Playing a session

1. Build the mod from the main folder, with any Java 17 or newer: `sh client-mod/gradlew -p trainer-mod build`, in PowerShell
   `client-mod\gradlew.bat -p trainer-mod build`. It is `trainer-mod/build/libs/mindcraft-trainer-1.0.0.jar`.
2. Put it into the `mods` folder of an instance with Minecraft 26.1.2, Fabric Loader 0.20.1 or newer, and Fabric API.
3. Unpack the zip of a task into the `saves` folder of that instance. It holds one folder, named like the task.
4. Open that world. A card tells the story. **F8** begins, and **F8** ends. The key can be changed in the controls.
5. While it records there is a red dot with the time at the top right. **Tab** shows the story again.
6. At the end the screen says "Saving..." and then the name of the file, in `trainer-recordings` in the folder of the instance.

F8 does nothing while a text field is open, and for one second after it began or ended a recording. Holding it counts as one press. A
world without a task cannot be recorded in. Leaving the world ends the recording.

A world that is open to others in the network cannot be recorded in either, and opening it ends a recording. So nothing is
recorded while other people can join it.

## What is recorded, and what never is

Only between the two presses of F8:

- each movement of the mouse, with a clock of microseconds, buttons, wheel, and the keys that do something in the game
- the view in each picture; in each tick the place, speed, keys held, health, what the crosshair is on, what the middle of the
  view rests on up to 128 blocks away, the ground and the room above the head
- which inventory is open, its slots and items, and the mouse in it. Of the keys only Escape, the one that opens the inventory, Shift,
  Ctrl, 0 to 9 and Q, and none of them while the recipe book is open or anything the mod does not know has the focus, such as a search
  field. Some mods, such as JEI, may keep their focus to themselves. Then these few keys are still recorded, but no other letter
- that some other screen is open, such as the chat or a menu, and for how long, but not which one
- if something went wrong, the word fault and its kind
- the settings that change how it feels: sensitivity, field of view, auto-jump, keys, window size

Never: what is typed in the chat, chat messages, what is in a menu or done there, the name of the account, paths of the computer,
anything outside a session. The land is not in the file: it comes from the seed of the task.

The game takes the events of the mouse from the system once a picture or while it waits for the next one. So the times are those at
which the events reached the game, not those of the mouse itself.

The file is written each half second, so a crash costs that much. `study/read.js` reads it, and its comments tell the
format. One that was cut off can be read up to there.

## Writing a task

A task is a JSON file in `tasks/`. `tasks/letter.json` is a good one to copy.

| Field | What |
| --- | --- |
| `id` | the name of the file, without `.json` |
| `title` | also the name of the world |
| `text` | the story, up to 1200 characters. It must not say or hint at what is looked at |
| `seed` | of the land |
| `start` | `at` as `[x, z]`, and which side the player is `facing` |
| `minutes` | how long about |
| `hidden.looks_at` | what the study looks at |
| `hidden.places` | the places on the way, in order: a `name`, `at` as `[x, z]`, `y` if it is not on the ground, and `build` if something is to be there |

`build` is a list of commands as in the game's console. `~ ~ ~` is on the ground at that place, below the leaves. The places
themselves and `hidden` stay in this repository: the world gets only `id`, `title` and `text`.

To choose places, draw a map: see the top of `tasks/map.js`.

## Making its world

```bash
node trainer-mod/tasks/world.js trainer-mod/tasks/letter.json          # makes trainer-mod/worlds/letter.zip
node trainer-mod/tasks/world.js trainer-mod/tasks/letter.json --walk   # and the bot goes to each place in it
```

This starts the test game without a window. On NZXT run it through `node tests/remote/agent.mjs --games 1 --`.

## Studying a recording

A recording belongs to whoever played, and so does all that comes out of it: neither goes into this repository. These programs take files from
anywhere and write where they are told. What each needs and gives is at its top.

- `study/study.js` tells walking from searching, reading and using something, and says for each part of the land how the view turns, what line the
  feet take, and the rhythm of the keys. Each value is a spread with how many cases it rests on. Where it says `go_to`, it is measured by the code
  that compares the bot's ways of walking (`tests/client/go_to/measure.js`).
- `study/bot.js` sends the bot to the same places in the same world with the same recorder, so that both are measured alike.
- `study/pictures.js` draws the way from above, and view and keys over time.
- `study/playback.js` plays a recording back as a film, and `study/strip.js` puts the keys and the mouse below it. The game does each tick anew with
  the keys that were held, and the player is put where the recording has them. How far apart the two were, and whether the crosshair was on the
  same block, is in `playback.json`: it shows that place, view and land are right. `study/check.js` shows the same in pictures.

## Checks

- The build fails when the mod uses any part of the game, of Java or of Fabric that is not in `read-only-allowed.txt`. Each line there
  says in which section it is and so what it may be used for. Lists, maps and arrays of the game may not be changed. The finished jar may
  hold only the checked classes and four known files. A set of classes and jars that break the rule on purpose must all be caught.
- `node tests/client/trainer/proofs.js <proof>` plays a game: `replay`, `silent`, `crash`, `cost`, `long`, `looks`, `trouble`. The top of that
  file says what each proves. `--alone` runs it without client-mod.
- `tests/unit/trainer.test.js` checks the tasks.
