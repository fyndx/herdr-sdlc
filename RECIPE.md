# Recipes

**Add a kind of phase.** Add an entry to `KINDS` in `mods/sdlc/lib/presets.js`: a title, one sentence the agent is given, and whether it `writes` code. It then appears in New task, personas and AI suggestions. Add it to a preset if it belongs in one.

**Add a preset.** Add an entry to `PRESETS` in the same file.

**Teach it an agent.** Any agent Herdr knows already works. To add session reopening, a model or enforced read-only, add an entry to `ADAPTERS` in `mods/sdlc/lib/adapters.js`: `launch(options)` returns extra arguments, `resume(id)` the arguments that reopen a session. Put flags that take several values before another flag, because Herdr adds the message last. Add the expected command to `test/lib.test.js`.

**Change what agents are told.** `mods/sdlc/lib/brief.js`. The only contract is: read the brief, write the result to the path in it.

**Change the layout.** Edit `~/.config/herdr-app/layouts/sdlc.json`. The parts are `tasks`, `head`, `canvas` and `detail`. The `tasks` part also keeps the data fresh, so leave it in.

## Things that surprised us

- `props()` is null after an `await`. Read it in `init`.
- `run()` returns nothing; the `herdr-app do` command returns the terminal it made.
- `herdr-app check` renders only the default part, without data. Look at every part in the app too.
- A mod in a background tab is not started until the tab is shown.
- Terminal addresses are reused, so sessions are linked with `hc` labels.
