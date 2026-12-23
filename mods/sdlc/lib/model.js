// The task model: parsing, updates and the state shown for each phase. No Herdr calls.
import { adapterFor } from "./adapters.js";

export const VERSION = 1;
const STARTING_MS = 45_000, SILENT_MS = 15_000;

export const slug = (text, max = 40) =>
  (text ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").slice(0, max).replace(/^-+|-+$/g, "") || "untitled";

export const newId = (random = Math.random) =>
  Array.from({ length: 8 }, () => "abcdefghijkmnpqrstuvwxyz23456789"[Math.floor(random() * 32)]).join("");

export const uuid = (random = Math.random) =>
  "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(random() * 16);
    return (c === "x" ? r : (r & 3) | 8).toString(16);
  });

const pad = (n) => String(n).padStart(2, "0");

export function newTask({ title, description = "", type = "feature", folders, startFolder, phases, worktree = false }, now = new Date(), id = newId()) {
  return {
    version: VERSION, revision: 1, id,
    dir: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${slug(title)}-${id.slice(0, 4)}`,
    title: title.trim(), description, type, folders, startFolder: startFolder ?? folders[0]?.path ?? "",
    worktree, worktrees: [], archived: false, createdAt: now.getTime(), phases,
  };
}

export const serialize = (value) => JSON.stringify(value, null, 1) + "\n";

/** Parses task.json or project.json. Never throws: a damaged file is shown, not hidden. */
export function parseDoc(text, kind) {
  let doc;
  try { doc = JSON.parse(text); } catch { return { error: "not valid JSON" }; }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return { error: "not an object" };
  if (doc.version > VERSION) return { error: "made by a newer version of this mod" };
  if (!Array.isArray(doc.folders)) return { error: "no folders" };
  if (kind === "task") {
    if (typeof doc.id !== "string" || typeof doc.title !== "string") return { error: "no id or title" };
    if (!Array.isArray(doc.phases) || doc.phases.some((p) => !p || typeof p.id !== "string" || !Array.isArray(p.runs))) return { error: "damaged phases" };
    return { doc: { worktrees: [], archived: false, description: "", revision: 1, ...doc } };
  }
  if (typeof doc.name !== "string") return { error: "no name" };
  return { doc: { context: [], personas: {}, preset: "feature", worktree: false, autoChecks: false, revision: 1, ...doc } };
}

export const lastRun = (phase) => phase.runs[phase.runs.length - 1] ?? null;
export const phaseOf = (task, id) => task.phases.find((p) => p.id === id);
export const labelKey = (taskId, phaseId) => `sdlc.${taskId}.${phaseId}`;

/** File names for a run, numbered by the phase's place when the run started. */
export function runFiles(task, phaseId, n) {
  const at = task.phases.findIndex((p) => p.id === phaseId);
  const base = `${pad(at + 1)}-${phaseId}${n > 1 ? `.run${n}` : ""}`;
  return { brief: `${base}.brief.md`, output: `${base}.md` };
}

export const settled = (phase) => phase.state === "approved" || phase.state === "skipped";
export const unlocked = (task, phaseId) => {
  const at = task.phases.findIndex((p) => p.id === phaseId);
  return task.phases.slice(0, at).every(settled);
};

/** The outputs a new run of this phase should read: the latest of every earlier phase. */
export function inputsFor(task, phaseId, sums) {
  const at = task.phases.findIndex((p) => p.id === phaseId);
  return task.phases.slice(0, at).filter((p) => p.state !== "skipped").flatMap((p) => {
    const run = lastRun(p);
    return run && sums[run.output] ? [{ phase: p.id, run: run.n, output: run.output, sum: sums[run.output] }] : [];
  });
}

/** Adds a run. Re-running reopens the phase; a send-back reopens everything up to where it came from. */
export function addRun(task, phaseId, run, sentBackFrom = null) {
  const phase = phaseOf(task, phaseId);
  const n = (lastRun(phase)?.n ?? 0) + 1;
  const made = { n, ...runFiles(task, phaseId, n), terminal: null, sessionId: null, baseShas: {}, inputs: [], checks: [], ...run, sentBackFrom };
  phase.runs.push(made);
  phase.state = "open";
  phase.approval = null;
  if (sentBackFrom) {
    const from = task.phases.findIndex((p) => p.id === phaseId), to = task.phases.findIndex((p) => p.id === sentBackFrom.phase);
    for (const p of task.phases.slice(from, to + 1)) if (p.state !== "skipped") { p.state = "open"; p.approval = null; }
  }
  return made;
}

export function approve(task, phaseId, sums, now = Date.now()) {
  const phase = phaseOf(task, phaseId), run = lastRun(phase);
  phase.state = "approved";
  phase.approval = { at: now, run: run?.n ?? null, sum: run ? sums[run.output] ?? null : null };
  if (run && !run.endedAt) run.endedAt = now;
}

export function setSkipped(task, phaseId, skipped) {
  const phase = phaseOf(task, phaseId);
  phase.state = skipped ? "skipped" : "open";
  phase.approval = null;
}

export function movePhase(phases, index, by) {
  const to = index + by;
  if (to < 0 || to >= phases.length) return phases;
  const next = [...phases];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

/** The live terminal of a run, by label: addresses can be reused, labels say what it is. One whose agent quit is a shell, and comes second. */
export function terminalOf(task, phase, run, terminals) {
  const ours = run ? terminals.filter((t) => t.state !== "finished" && t.labels?.[labelKey(task.id, phase.id)] === String(run.n)) : [];
  return ours.find((t) => !t.program?.shell) ?? ours[0] ?? null;
}

/** True if the run read an earlier output that has since been replaced or edited. */
export function outdated(task, phase, sums) {
  const run = lastRun(phase);
  return Boolean(run?.inputs?.some((input) => {
    const source = phaseOf(task, input.phase);
    if (!source || source.state === "skipped") return false;
    const latest = lastRun(source);
    return latest && (latest.n !== input.run || (sums[latest.output] && sums[latest.output] !== input.sum));
  }));
}

/** What the canvas shows for one phase. `sums` maps output files to their checksum (empty files are absent). */
export function phaseView(task, phase, { terminals = [], sums = {}, now = Date.now(), offline = false }) {
  const run = lastRun(phase);
  const terminal = terminalOf(task, phase, run, terminals);
  const hasOutput = Boolean(run && sums[run.output]);
  const base = { run, terminal, hasOutput, outdated: outdated(task, phase, sums), offline };
  if (phase.state === "approved") return { ...base, state: "approved" };
  if (phase.state === "skipped") return { ...base, state: "skipped" };
  if (!run) return { ...base, state: unlocked(task, phase.id) ? "ready" : "locked" };
  if (run.launchError) return { ...base, state: "failed" };
  const status = terminal?.status ?? null;
  if (status === "blocked" || status === "error") return { ...base, state: "needs_you" };
  if (status === "working") return { ...base, state: "running" };
  if (hasOutput || run.markedDone) return { ...base, state: "review" };
  // An agent that reports its status but hasn't yet is waiting at a question of its own, like whether to trust a folder.
  const waiting = terminal && status === null && !terminal.program?.shell && !run.attached && adapterFor(run.agent)?.reports;
  if (waiting && now - (run.startedAt ?? 0) >= SILENT_MS) return { ...base, state: "needs_you" };
  // An agent that has just started is idle, or still a shell, before it reads its brief.
  if (offline || now - (run.startedAt ?? 0) < STARTING_MS) return { ...base, state: "running" };
  if (terminal && status === null && !terminal.program?.shell) return { ...base, state: "running", silent: true };
  return { ...base, state: "no_output" };
}

const RANK = ["needs_you", "failed", "no_output", "review", "running", "ready"];
/** A task's one-word state: the most urgent of its phases. */
export function taskState(task, context) {
  if (task.archived) return "archived";
  if (task.phases.length && task.phases.every(settled)) return "done";
  // Output that is out of date can wait while an earlier phase is being redone.
  const states = task.phases.map((p) => ({ p, v: phaseView(task, p, context) }))
    .filter(({ p, v }) => !(v.outdated && v.state === "review" && !unlocked(task, p.id))).map(({ v }) => v.state);
  return RANK.find((s) => states.includes(s)) ?? "ready";
}

export const wantsYou = (state) => ["needs_you", "failed", "no_output", "review"].includes(state);

export function matches(query, task, project) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = [task.title, task.description, task.type, project?.name, ...task.phases.flatMap((p) => [p.title, ...p.runs.flatMap((r) => [r.agent, r.persona, r.sessionId, r.terminal])])]
    .filter(Boolean).join(" ").toLowerCase();
  return words.every((w) => text.includes(w));
}

/** Latest result of each check, with whether the code has changed since. */
export function checksOf(run, codeSums = {}) {
  return (run?.checks ?? []).map((c) => ({ ...c, stale: c.state !== "running" && Boolean(codeSums[c.folder]) && codeSums[c.folder] !== c.codeSum }));
}
