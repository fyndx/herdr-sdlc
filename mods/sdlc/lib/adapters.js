// Optional extras per agent. An agent that isn't here still works: it is started
// plainly and told, in its brief, what to read and where to write.
// The task folder gets allow rules instead of --add-dir: narrower, and --add-dir asks about each new folder.
const claudeAccess = (dirs, taskDir) => {
  const others = dirs.filter((d) => d !== taskDir);
  return ["--allowedTools", `Read(/${taskDir}/**)`, `Edit(/${taskDir}/**)`, ...(others.length ? ["--add-dir", ...others] : [])];
};
const claude = {
  launch: ({ dirs, folders, taskDir, sessionId, model, readOnly }) => [
    ...(readOnly && folders.length ? ["--disallowedTools", ...folders.map((f) => `Edit(/${f}/**)`)] : []),
    ...claudeAccess(dirs, taskDir),
    ...(model ? ["--model", model] : []),
    // Last on purpose: --add-dir takes any number of values and would swallow a message after it.
    ...(sessionId ? ["--session-id", sessionId] : []),
  ],
  resume: (id, dirs) => [...claudeAccess(dirs, dirs[0]), "--resume", id],
  ownSession: true,
  reports: true, // Tells Herdr its status as soon as a session is open.
  readOnly: "File edits in the project are blocked. Shell commands still follow your normal approvals.",
};
const codex = {
  launch: ({ dirs, taskDir, model, readOnly }) => [
    // Codex can write only below its working root, so read-only means rooting it in the task folder.
    // The sandbox is explicit because a folder Codex doesn't trust yet is read-only, and then it refuses --add-dir.
    "--sandbox", "workspace-write", ...(readOnly ? ["-C", taskDir] : dirs.flatMap((d) => ["--add-dir", d])),
    ...(model ? ["-m", model] : []),
  ],
  resume: (id) => ["resume", id],
  // Codex names its session files after the session; the brief's path identifies ours.
  findSession: (brief) => ["sh", "-c", 'grep -rlF -- "$1" "${CODEX_HOME:-$HOME/.codex}/sessions" 2>/dev/null | sort | tail -n 1', "sh", brief],
  sessionFrom: (out) => /([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.jsonl/.exec(out)?.[1] ?? null,
  readOnly: "Writing outside the task folder is blocked by Codex's sandbox unless you approve it.",
};
const UUID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/;
const cursor = {
  // Its plan and ask modes can't write the result file either, so read-only stays an instruction.
  launch: ({ dirs, sessionId, model }) => [...dirs.flatMap((d) => ["--add-dir", d]), ...(model ? ["--model", model] : []), ...(sessionId ? ["--resume", sessionId] : [])],
  resume: (id, dirs) => [...dirs.flatMap((d) => ["--add-dir", d]), "--resume", id],
  // Cursor names a chat itself; asking for an empty one first gives its id before the agent starts.
  newSession: (run) => [...run, "create-chat"],
  idFrom: (out) => UUID.exec(out)?.[0] ?? null,
};
const ADAPTERS = { claude, codex, cursor };
export const adapterFor = (key) => ADAPTERS[key] ?? null;

/** Herdr passes --no-daemon to Codex; versions without a daemon refuse to start with it. */
export const withoutFlag = (agent, flag) => ({ ...agent, run: agent.run.filter((a) => a !== flag) });

export function launchArgv(agent, options) {
  return [...agent.run, ...(adapterFor(agent.key)?.launch(options) ?? [])];
}
export function resumeArgv(agent, id, dirs) {
  const adapter = adapterFor(agent.key);
  if (!adapter?.resume || !id) return null;
  return agent.key === "codex" ? [...agent.run, ...adapter.resume(id)] : [...agent.run, ...adapter.resume(id, dirs)];
}
export const readOnlyNote = (key) => adapterFor(key)?.readOnly ?? "This agent is only told not to edit code. Nothing enforces it.";

const schema = (kinds) => JSON.stringify({
  type: "object", additionalProperties: false, required: ["phases", "reason"],
  properties: { phases: { type: "array", items: { type: "string", enum: kinds } }, reason: { type: "string" } },
});

export const canSuggest = (key) => key === "claude" || key === "codex";

export function suggestArgv(key, prompt, kinds) {
  if (key === "claude") return ["sh", "-c", 'exec claude -p --output-format json --json-schema "$1" --allowedTools "Read,Grep,Glob" --no-session-persistence "$2" </dev/null', "sh", schema(kinds), prompt];
  if (key === "codex") return ["sh", "-c", 'f=$(mktemp) && printf %s "$1" >"$f" && codex exec --ephemeral -s read-only --skip-git-repo-check --output-schema "$f" "$2" </dev/null; c=$?; rm -f "$f"; exit $c', "sh", schema(kinds), prompt];
  return null;
}

export const suggestPrompt = (title, description, kinds) =>
  `Choose the development phases for this task. Look at the project briefly if it helps. Use as few phases as the task needs, in order, from: ${kinds.join(", ")}. Give a one-sentence reason.\n\nTask: ${title}\n\n${description}`;

/** Reads an agent's suggestion; only known phase kinds get through. */
export function parseSuggestion(text, kinds) {
  const candidates = [text, ...(text.match(/\{[\s\S]*\}/) ?? [])];
  for (const c of candidates) {
    let v;
    try { v = JSON.parse(c); } catch { continue; }
    v = v?.structured_output ?? v;
    if (typeof v?.result === "string") { const inner = parseSuggestion(v.result, kinds); if (inner) return inner; }
    const phases = Array.isArray(v?.phases) ? v.phases.filter((k) => kinds.includes(k)).slice(0, 8) : [];
    if (phases.length) return { phases, reason: typeof v.reason === "string" ? v.reason : "" };
  }
  return null;
}
