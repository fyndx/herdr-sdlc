// Starting agents, reopening their sessions, checks and worktrees.
import { exec, run as command, spaces, terminals, shared, setShared, appHome, readTextFile, knownAgents } from "herdr";
import { addRun, approve, inputsFor, labelKey, lastRun, phaseOf, terminalOf, uuid } from "./lib/model.js";
import { adapterFor, launchArgv, resumeArgv, withoutFlag } from "./lib/adapters.js";
import { buildBrief, failedChecks, firstMessage } from "./lib/brief.js";
import { CHANGES, CODE_SUM, parseChanges } from "./lib/scan.js";
import { KINDS } from "./lib/presets.js";
import { allTasks, homeOf, message, must, projectBy, sh, updateTask, writeFile } from "./store.js";

/** Runs an app command through its CLI, which says what it made; run() doesn't. */
async function app(name, args) {
  const flags = Object.entries(args).filter(([, v]) => v !== undefined && v !== null).flatMap(([k, v]) => [`--${k}`, typeof v === "string" ? v : JSON.stringify(v)]);
  const out = await must(exec("env", [`HERDR_APP_HOME=${appHome()}`, "herdr-app", "do", name, ...flags], { timeout: 90_000 }), "Herdr could not start it");
  return JSON.parse(out);
}

/** A task's folders where its agents work: its worktrees if it has them, with the project's commands. */
export function foldersOf(item) {
  const configured = projectBy(item.projectKey)?.doc.folders ?? [];
  return item.doc.folders.map((f) => ({ ...f, ...configured.find((c) => c.path === f.path), source: f.path, path: item.doc.worktrees.find((w) => w.folder === f.path)?.path ?? f.path }));
}
export const startFolderOf = (item) => { const all = foldersOf(item); return (all.find((f) => f.source === item.doc.startFolder) ?? all[0])?.path; };

async function open(item, { name, folder, argv, task }) {
  const own = item.doc.worktrees.length > 0, key = own ? item.key : item.projectKey, known = shared("sdlc.spaces")?.[key];
  const list = spaces().filter((s) => (s.machine ?? null) === item.machine);
  const space = list.find((s) => s.id === known) ?? (own ? null : list.find((s) => s.folder === folder));
  const made = space
    ? await app("tab.new", { space: space.id, name, folder, argv, task })
    : await app("space.new", { name: own ? item.doc.title : projectBy(item.projectKey)?.doc.name, folder, tab: name, argv, task, machine: item.machine ?? "" });
  if (made.space !== known) setShared("sdlc.spaces", { ...shared("sdlc.spaces"), [key]: made.space });
  if (!made.terminal) throw new Error("Herdr did not say which terminal it started.");
  return made;
}

const label = (address, item, phaseId, n) => must(exec("hc", ["label", address, `${labelKey(item.doc.id, phaseId)}=${n}`]), "Could not link the session");

async function usable(agent, on) {
  if (!agent.run.includes("--no-daemon")) return agent;
  const r = await exec(agent.run[0], ["--no-daemon", "--version"], { on }).catch(() => null);
  return r?.code === 0 ? agent : withoutFlag(agent, "--no-daemon");
}

/** A session id from agents that hand one out. Without it the agent still starts; only reopening it is lost. */
async function newSession(adapter, agent, cwd, on) {
  if (!adapter?.newSession) return null;
  const [cmd, ...args] = adapter.newSession(agent.run);
  const r = await exec(cmd, args, { cwd, on, timeout: 20_000 }).catch(() => null);
  return r?.code === 0 ? adapter.idFrom(r.stdout) : null;
}

/** Starts a phase: writes its brief, launches the agent and links the terminal. */
export async function startPhase(item, phaseId, { persona, agent, note = "", back = null }) {
  const project = projectBy(item.projectKey), folders = foldersOf(item), on = item.machine;
  const folder = startFolderOf(item);
  if (!folder) throw new Error("This task has no folder to work in.");
  const baseShas = {};
  for (const f of folders) {
    const r = await exec("git", ["rev-parse", "HEAD"], { cwd: f.path, on });
    if (r.code === 0) baseShas[f.path] = r.stdout.trim();
  }
  const adapter = adapterFor(agent.key), sessionId = adapter?.ownSession ? uuid() : await newSession(adapter, agent, folder, on);
  const inputs = inputsFor(item.doc, phaseId, item.sums), last = lastRun(phaseOf(item.doc, phaseId));
  // A send-back brings the failed checks itself.
  const before = last && { output: item.sums[last.output] ? last.output : null, checks: back ? "" : failedChecks(last) };
  let brief;
  // Saved before launching, so a started agent always has a record.
  const run = await updateTask(item, (doc) => {
    const phase = phaseOf(doc, phaseId);
    const made = addRun(doc, phaseId, { persona: persona?.name ?? null, agent: agent.key, sessionId, baseShas, inputs, startedAt: Date.now() }, back && { phase: back.phase, run: back.run, note: back.note });
    brief = buildBrief({
      task: doc, phase, run: made, project: project?.doc, notes: [project?.notes, note].filter(Boolean).join("\n\n"), persona, taskDir: item.dir, folders,
      inputs: inputs.map((i) => ({ ...i, title: phaseOf(doc, i.phase).title })), back, before,
    });
    return made;
  });
  const write = (change) => updateTask(item, (doc) => change(phaseOf(doc, phaseId).runs.find((r) => r.n === run.n)));
  try {
    const path = `${item.dir}/${run.brief}`;
    await writeFile(on, path, brief);
    const readOnly = persona?.access === "read-only";
    const dirs = [item.dir, ...folders.map((f) => f.path).filter((p) => p !== folder)];
    const argv = launchArgv(await usable(agent, on), { dirs, folders: folders.map((f) => f.path), taskDir: item.dir, sessionId, model: persona?.model, readOnly });
    const made = await open(item, { name: `${item.doc.title.slice(0, 28)} · ${phaseOf(item.doc, phaseId).title}`, folder, argv, task: firstMessage(path) });
    await label(made.terminal, item, phaseId, run.n);
    await write((r) => { r.terminal = made.terminal; });
  } catch (e) {
    await write((r) => { r.launchError = message(e); }).catch(() => {});
    throw e;
  }
}

/** Shows a run's session: its live terminal, else the same conversation resumed. */
export async function openSession(item, phase, run) {
  const live = terminalOf(item.doc, phase, run, terminals()), reopens = run.sessionId || adapterFor(run.agent)?.findSession;
  if (live && !(live.program?.shell && reopens)) { command("agent.focus", { terminal: live.address }); command("pane.focus", { terminal: live.address }); return; }
  const known = (await knownAgents({ on: item.machine })).find((a) => a.key === run.agent), adapter = adapterFor(run.agent);
  if (!known?.installed) throw new Error("That session has ended and its agent is not installed here.");
  let id = run.sessionId;
  if (!id && adapter?.findSession) {
    const [cmd, ...args] = adapter.findSession(`${item.dir}/${run.brief}`);
    id = adapter.sessionFrom((await exec(cmd, args, { on: item.machine })).stdout);
  }
  const folder = startFolderOf(item), argv = resumeArgv(await usable(known, item.machine), id, [item.dir, ...foldersOf(item).map((f) => f.path).filter((p) => p !== folder)]);
  if (!argv) throw new Error("That session has ended and this agent cannot reopen it. Its brief and output are still here; start the phase again to continue.");
  const made = await open(item, { name: `${item.doc.title.slice(0, 28)} · ${phase.title}`, folder, argv });
  await label(made.terminal, item, phase.id, run.n);
  await updateTask(item, (doc) => { const r = phaseOf(doc, phase.id).runs.find((x) => x.n === run.n); r.terminal = made.terminal; r.sessionId = id; });
}

/** Links an agent that is already running to a phase, as a new run. */
export async function attach(item, phaseId, terminal) {
  const args = terminal.foreground?.argv ?? [], at = args.findIndex((a) => a === "--resume" || a === "--session-id");
  const agent = terminal.program?.key ?? "agent";
  const run = await updateTask(item, (doc) => addRun(doc, phaseId, { agent, attached: true, terminal: terminal.address, sessionId: agent === "claude" && at >= 0 ? args[at + 1] ?? null : null, startedAt: Date.now() }));
  await label(terminal.address, item, phaseId, run.n);
}

export async function askForOutput(item, run, terminal) {
  await must(exec("hc", ["send", terminal.address, `Write your result for this phase as Markdown to ${item.dir}/${run.output} now. Start with a short summary, and say plainly what is not done.`]), "Could not send");
}

export async function approvePhase(item, phaseId, changes) {
  await updateTask(item, (doc) => { approve(doc, phaseId, item.sums); const r = lastRun(phaseOf(doc, phaseId)); if (r && changes) r.changes = changes; });
}

// What changed in the code since a run started.
export async function changesOf(item, run) {
  const out = [];
  for (const f of foldersOf(item)) {
    const base = run.baseShas?.[f.path];
    if (!base) continue;
    const r = await sh(CHANGES, [base], { cwd: f.path, on: item.machine });
    if (r.code === 0) out.push({ label: f.label || f.path.split("/").pop(), path: f.path, ...parseChanges(r.stdout) });
  }
  return out;
}
export async function codeSum(path, on) {
  const r = await sh(CODE_SUM, [], { cwd: path, on });
  return r.code === 0 ? r.stdout.trim() : null;
}

// Checks: the project's own commands, run by Herdr, so a pass does not rest on an agent's word.
export const checkable = (item) => foldersOf(item).some((f) => f.test || f.lint);
export async function runChecks(item, phaseId) {
  const started = [];
  for (const f of foldersOf(item)) for (const name of ["test", "lint"]) {
    if (!f[name]) continue;
    const check = { name, folder: f.path, label: f.label ?? "", command: f[name], startedAt: Date.now(), codeSum: await codeSum(f.path, item.machine) };
    try {
      const out = await must(exec("hc", ["run", "--bg", "--json", "--no-parent", "--no-notify", "--cwd", f.path, ...(item.machine ? ["--on", item.machine] : []), "--label", `sdlc.check=${item.doc.id}`, "--", "sh", "-c", f[name]]), "Could not start");
      started.push({ ...check, state: "running", terminal: JSON.parse(out).address });
    } catch (e) { started.push({ ...check, state: "failed", tail: message(e), exitCode: null }); }
  }
  await updateTask(item, (doc) => { lastRun(phaseOf(doc, phaseId)).checks = started; });
}

const settling = new Set();
/** Records checks that have finished, including ones that ended while the window was closed. */
export async function settleChecks(item) {
  if (settling.has(item.key)) return;
  settling.add(item.key);
  try {
    for (const phase of item.doc.phases) for (const run of phase.runs) for (const check of run.checks ?? []) {
      if (check.state !== "running") continue;
      const r = await exec("hc", ["get", check.terminal]);
      let result;
      if (r.code === 3) result = { state: "lost", tail: "The check's terminal is gone, so its result is unknown. Run it again." };
      else if (r.code !== 0) continue;
      else {
        const t = JSON.parse(r.stdout);
        if (t.state === "live") continue;
        const tail = (await exec("hc", ["read", check.terminal, "--lines", "60"])).stdout.trimEnd().slice(-6000);
        result = { state: t.exit_code === 0 ? "passed" : "failed", exitCode: t.exit_code, tail, endedAt: t.finished_ms ?? Date.now() };
      }
      await updateTask(item, (doc) => {
        const found = phaseOf(doc, phase.id)?.runs.find((x) => x.n === run.n)?.checks.find((c) => c.terminal === check.terminal);
        if (found) Object.assign(found, result);
      });
      if (result.state !== "lost") await exec("hc", ["rm", check.terminal]);
    }
  } finally { settling.delete(item.key); }
}
export const hasRunningChecks = (item) => item.doc.phases.some((p) => p.runs.some((r) => r.checks?.some((c) => c.state === "running")));

// Worktrees: a checkout of its own, so tasks in one repo don't touch each other's files.
async function worktreeRoot(on) {
  let set;
  try { set = JSON.parse(await readTextFile(`${appHome()}/settings.json`) ?? "{}").worktrees?.directory; } catch { /* the default */ }
  set ||= "~/.herdr/worktrees";
  return set.startsWith("~") ? (await homeOf(on)) + set.slice(1) : set;
}
export async function repoInfo(path, on) {
  const r = await sh('git rev-parse --show-toplevel --show-prefix && printf "\\036" && git status --porcelain | head -n 1', [], { cwd: path, on }).catch(() => null);
  if (r?.code !== 0) return null;
  const [where, dirty] = r.stdout.split("\x1e"), [top, prefix = ""] = where.split("\n");
  return { top, prefix: prefix.replace(/\/$/, ""), dirty: Boolean(dirty.trim()) };
}
export async function makeWorktrees(doc, project, progress) {
  const on = project.machine, root = await worktreeRoot(on), branch = `sdlc/${doc.dir.slice(11)}`, made = new Map(), out = [];
  try {
    for (const f of doc.folders) {
      const repo = await repoInfo(f.path, on);
      if (!repo) throw new Error(`${f.path} is not a git repository.`);
      if (!made.has(repo.top)) {
        progress(`Making a worktree of ${repo.top.split("/").pop()}…`);
        const path = `${root}/${repo.top.split("/").pop()}/${branch.replace(/\//g, "-")}`;
        await must(exec("git", ["worktree", "add", "-b", branch, path], { cwd: repo.top, on, timeout: 300_000 }), "Git could not make the worktree");
        made.set(repo.top, path);
      }
      const top = made.get(repo.top), path = repo.prefix ? `${top}/${repo.prefix}` : top;
      out.push({ folder: f.path, path, top, repo: repo.top, branch });
      const setup = project.doc.folders.find((c) => c.path === f.path)?.setup;
      if (setup) { progress(`Running setup in ${f.label || f.path.split("/").pop()}…`); await must(sh(setup, [], { cwd: path, on, timeout: 600_000 }), "Setup failed"); }
    }
  } catch (e) {
    // Only what was made just now, and git itself refuses if setup left files in it.
    const kept = [];
    for (const [top, path] of made) {
      if ((await exec("git", ["worktree", "remove", path], { cwd: top, on })).code !== 0) kept.push(path);
      else await exec("git", ["branch", "-d", branch], { cwd: top, on });
    }
    throw new Error(message(e) + (kept.length ? ` The new worktree was kept at ${kept.join(", ")}.` : ""));
  }
  return out;
}
/** Removes a task's worktrees. Git refuses when there is uncommitted work, and that refusal stands. */
export async function removeWorktrees(item) {
  const tops = new Set(item.doc.worktrees.map((w) => w.top));
  // Look at all of them first, so one with work in it doesn't leave the task with half its folders.
  for (const top of tops) {
    const left = await must(exec("git", ["status", "--porcelain"], { cwd: top, on: item.machine }), `Could not check ${top}`);
    if (left.trim()) throw new Error(`Kept the worktree: ${top} has uncommitted work.`);
  }
  for (const top of tops) {
    const repo = item.doc.worktrees.find((w) => w.top === top).repo;
    await must(exec("git", ["worktree", "remove", top], { cwd: repo, on: item.machine }), "Kept the worktree");
    await updateTask(item, (doc) => { doc.worktrees = doc.worktrees.filter((w) => w.top !== top); });
  }
}

/** Other tasks with an agent at work in the same folder. */
export function sharing(item, isRunning) {
  const mine = new Set(foldersOf(item).map((f) => f.path));
  return allTasks().filter((t) => t.key !== item.key && t.machine === item.machine && !t.doc.archived && isRunning(t) && foldersOf(t).some((f) => mine.has(f.path)));
}
export const writesCode = (phase) => KINDS[phase.kind]?.writes ?? true;
