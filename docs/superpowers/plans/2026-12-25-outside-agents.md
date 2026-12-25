# Plan: custom client milestone 2, "Outside agents"

Implements milestone 2 of [the design](../specs/2026-12-25-custom-client-design.md). The design decides behaviour; this
says how it is built.

## Pieces

| Piece | Where | Does |
| --- | --- | --- |
| MCP server | `src/body/mcp.js` | Started by the agent's app over stdio. Lists the tools and passes calls on. Decides nothing |
| Tool list | `src/body/tools.js` | One tool for each entry in `TASKS`, plus status, inventory, view, wait, stop and resume |
| Outside agents | `src/body/outside_agents.js` | In the mindcraft process: runs the tools on the body and the `TaskRunner`, words the results |
| Tasks | `src/body/skills/index.js` | Each task now carries its description and params, for the tools and the built-in brain |
| Drivers | `src/body/task_runner.js` | Knows who has the body, and settles who gets it |
| Label | `client-mod/` | `take` carries the driver's name, and the label shows it. The protocol becomes 2 |

## Decisions

- **stdio, not HTTP.** All three apps can start a local stdio server. Claude Desktop's own connectors are for servers on
  the internet, so it could not reach HTTP on this PC without a bridge. With stdio there is no HTTP server for a web page to
  reach, and no secret to paste into an app: `mcp.js` reads port and token from `client.json`, as the mod does.
- **`mcp.js` to mindcraft** is the port the mod already uses, path `/agent`, with the same token. Any Origin header and any
  Host but this PC is refused.
- **Long tasks:** a call answers after 20 seconds at most. A task that is not done by then goes on, and `wait` gives its
  result. That is below the shortest time limit of the usual clients (60 seconds).
- **One driver at a time.** The owner's word in the game comes first: when the built-in brain acts on `/bot`, it takes over
  from an outside agent, which is told so. The other way round the outside agent is refused until the brain is done. Of
  two outside agents the one driving keeps the body.
- **After a task** an outside agent keeps control for 30 seconds, since it thinks between calls. The owner's input in that
  time stops it as usual. Then, or when it calls `stop` or its app closes, the owner has control again.
- **After a stop by the owner** every task is refused, with the reason and the rule to ask the owner first, until the agent
  calls `resume` or the owner types `/bot resume`. A `/bot` message is for the built-in brain and does not lift it.
- **No model:** with `"model": "none"`, or a model that cannot be made (no API key), the agent runs without a brain, and
  `/bot` says so.

## Order

1. Runner with drivers, tasks with descriptions, tools, outside agents, MCP server; unit tests with a fake body and a real
   MCP client over stdio.
2. No model, and the reason when Claude Code is not signed in.
3. Mod: the driver's name on the label.
4. World test in a real client with a real MCP client.
5. Docs and PR.
