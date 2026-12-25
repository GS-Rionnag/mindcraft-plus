# Plan: custom client milestone 1, "Take over"

Implements milestone 1 of [the design](../specs/2026-12-25-custom-client-design.md). The design decides behaviour; this
says how it is built.

## Pieces

| Piece | Where | Does |
| --- | --- | --- |
| Input | `client-mod/.../input/` | The only code that emits input: calls the game's own key, button and mouse-move handlers |
| Guard | `control/Guard` | Decides for each physical event: pass, swallow, or stop the bot. Plain Java, unit tested |
| Motor | `motor/` | Holds the wanted keys and aim point; per tick makes the real keys match, per frame moves the mouse |
| Reader | `reader/` | The player's own state, and sight: rays from the eye inside the field of view |
| Link | `link/` | WebSocket client to Node, on 127.0.0.1 with a token |
| Input-only check | `client-mod/buildSrc/` | Reads the compiled mod and fails the build on any game member not on a reviewed list |
| Body | `src/body/` | WebSocket server, `ClientBody` (read and act), skills, `TaskRunner` |
| Agent | `src/body/client_agent.js` | The LLM agent on a body: `/bot` messages, private replies, the rebuilt commands |
| World test | `client-mod/src/dev/`, `tests/client/` | A development client in a throwaway world, driven by a script |

## Decisions

- **Node listens, the mod connects.** The mod then opens no port, and can retry until mindcraft is started. Both read
  the port and token from `~/.mindcraft-plus/client.json`, which Node creates, so the owner copies nothing.
- **Physical or bot?** The bot's input enters through the same handlers as real input, inside a flag. Anything that
  arrives without the flag is physical.
- **Unfocused play:** while the bot has control the game is told its window is active, so it neither pauses nor ignores
  the mouse. Real focus is still read from the window for the guard.
- **Sight:** Node never gets a block list from the world. It can ask what a sweep of rays over the view hits, or ask about
  given positions, which are answered only if a ray reaches them. The rest is "not seen".
- **Walking** is straight at a visible spot. The strip of ground ahead must have been seen and be walkable; a wall, a step
  up, a drop, a liquid or unseen ground ends the walk with the reason. No jumping (milestone 4).
- **Drivers:** `TaskRunner` takes `{name, params}`, takes control, runs the skill, and reports. It remembers an interrupted
  task for resume, and refuses tasks after the owner stopped it until a new request. It does not import the agent.

## Order

1. Mod: input, guard, motor, reader, link, label, `/bot`; unit tests for guard and aim curve.
2. Input-only check, and fixtures that break the rule in each known way, checked on every build.
3. Node: link, body, skills, runner, agent, `body` setting; unit tests with a fake mod.
4. World test in a real client: connect, look, walk, stop, resume, chat, unfocused, minimized, disconnect.
5. Docs and PR.
