# Mindcraft client mod

Lets mindcraft play through your own Minecraft client, with your keyboard and mouse. For Minecraft 26.1.2 with Fabric.
So far it can look around, walk to things in sight, and talk with you
([milestone 1](../docs/superpowers/specs/2026-12-25-custom-client-design.md)).

The bot plays as your account. Use it only where the server allows that.

## 1. Build the mod

In PowerShell, in this folder:

```powershell
.\gradlew.bat build
```

This needs any Java 17 or newer. The first time it downloads Gradle, Minecraft and a Java 25 for itself into
`%USERPROFILE%\.gradle`; nothing is installed on the system. The mod is `build\libs\mindcraft-client-0.1.0.jar`.

## 2. Install it in Prism

1. Add Instance: Minecraft **26.1.2**, mod loader **Fabric** 0.20.1 or newer.
2. Edit the instance, Mods, Download mods: **Fabric API**.
3. Same page, Add file: the jar from step 1.

After a change to the mod, build again and replace the jar.

## 3. Start mindcraft

1. In `settings.js` in the main folder, set `"body": "client"` and one profile. `host`, `port` and `auth` are not used.
2. Run `npm install` once, then `node main.js`.
3. Start the instance and join a world, in either order. When they have found each other a label appears at the top left.

The first start of mindcraft makes `%USERPROFILE%\.mindcraft-plus\client.json`, with the port and a secret token. The mod
reads the same file, so there is nothing to copy. Do not share it.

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

## What it cannot do yet

Jump, swim, climb, go around things, open doors or menus, mine, build or fight. It walks in a straight line over open
ground and stops, saying why, at anything else. If you die you have to press Respawn. It does not defend itself.

## For developers

- `gradlew build` also runs the unit tests and the check that the mod acts only through input. The check's list is
  `input-only-allowed.txt`.
- `npm run test:client` in the main folder plays through all of this in a separate test client. It never touches your
  instances.
