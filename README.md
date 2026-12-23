# Herdr SDLC

[![CI](https://github.com/fyndx/herdr-sdlc/actions/workflows/ci.yml/badge.svg)](https://github.com/fyndx/herdr-sdlc/actions/workflows/ci.yml)

A Herdr layout and mod that organises agent sessions by **task** instead of by terminal. A task goes through phases (plan, code, review…). Each phase remembers which agent worked on it, what it was told, what it produced and what changed in the code, and a canvas shows all of it.

It works with any agent Herdr can launch.

## Install

Needs the Herdr desktop app, opened at least once.

```sh
./scripts/install.sh
herdr-app do layout.switch --name sdlc
```

This links the mod and adds an `sdlc` layout. Your other layouts are not touched; Cmd+Shift+L on macOS (Ctrl+Shift+L elsewhere) switches between them.

To remove it, switch to another layout, then delete `mods/sdlc` (a link) and `layouts/sdlc.json` from `~/.config/herdr-app`. Your tasks stay where they are.

## Use

1. **Add a project**: one or more folders on one machine. Give each folder its test and lint commands if you want Herdr to run checks.
2. **New task**: describe it, then choose phases from a preset, by hand, or with *Suggest with Claude* or *Suggest with Codex*.
3. **Start** a phase. Its persona and agent are preselected; change either. The agent reads a brief that points to the results you approved earlier.
4. When the result appears, read it on the right, then **Approve** or **Send back**. Nothing moves on by itself.
5. **Open session** returns to a phase's agent, even after its terminal closed (Claude Code, Codex and Cursor).

Already have an agent running? Select a phase and use **Attach session**.

### What the states mean

| State | Meaning |
|---|---|
| Ready / Waiting | Can start / an earlier phase is not approved |
| Running | The agent is working |
| Needs you | The agent is asking something |
| Review output | The result is written |
| No output | The agent stopped without a result: ask for it, mark it done, or run it again |
| outdated | An earlier phase changed after this one read it |

## Where things are kept

`~/.herdr-sdlc` by default. **Settings** can use another folder or an Obsidian vault, and each machine has its own. Everything is Markdown plus one `task.json` per task:

```
<root>/<project>/<date>-<task>/
  task.json            state, written by the mod
  task.md              overview with links
  01-plan.brief.md     what the agent was told
  01-plan.md           what it produced
  02-code.run2.md      a second run keeps the first
```

Tasks for a remote machine are stored on that machine, because its agents read and write them there. If a folder syncs, the plans and reviews in it sync too, including any code they quote.

## Personas

A persona is who does a phase: instructions, plus an optional agent, model and access. They are Markdown files in `_personas/` under this Mac's storage folder. Your choice at Start wins, then the project's, then your default.

"Read only" is enforced differently by each agent:

| Agent | Read only | Reopen a closed session | Suggest phases |
|---|---|---|---|
| Claude Code | File edits in the project are denied; shell commands follow your normal approvals | yes | yes |
| Codex | Its sandbox can only write to the task folder | yes | yes |
| Cursor | Only told so in the brief | yes | no |
| Others | Only told so in the brief | while its terminal is open | no |

## Worktrees and checks

- **Worktree per task** makes a branch `sdlc/<task>` and a checkout for each repo. Archiving offers to remove it; Git refuses if there is uncommitted work, and branches are always kept.
- **Checks** run your project's commands in Herdr, so a pass does not rest on an agent's word. They go stale when the code changes.

## Good to know

- Codex always starts in its `workspace-write` sandbox, because it refuses extra folders otherwise.
- Claude Code asks once about a project's second folder if you have never opened Claude there.
- Cursor asks once per task to trust the task folder; otherwise it would stop at the end to ask before writing its result.
- Agents that don't report a status to Herdr, such as Cursor, show "Running or waiting" until their result file appears. Open the session if it takes long.
- While Herdr's window is covered or hidden, tasks refresh every 30 seconds instead of every 5.
- Without a worktree, tasks in the same folder share one set of changes. The canvas warns when that happens.
- "ChatGPT" means Codex CLI. The ChatGPT app is not a terminal program.

## Develop

```sh
bun test            # the logic in mods/sdlc/lib
scripts/syntax.sh   # every file parses
scripts/check.sh    # loads every part in Herdr's checker; needs the app
```

`lib/` has no Herdr imports. `store.js` reads and writes tasks, `launch.js` starts agents, the other files are UI. See [RECIPE.md](RECIPE.md) to extend it.

CI runs the first two on Linux and macOS.

## License

[MIT](LICENSE), except `layouts/sdlc.json`, which is adapted from Herdr under the [Apache License 2.0](layouts/NOTICE.md).
