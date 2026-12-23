import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { spawnSync } from "child_process";
import * as m from "../mods/sdlc/lib/model.js";
import { phasesFrom, PRESETS, KINDS } from "../mods/sdlc/lib/presets.js";
import { parsePersona, personaText, choosePersona, chooseAgent } from "../mods/sdlc/lib/persona.js";
import { launchArgv, resumeArgv, parseSuggestion, adapterFor } from "../mods/sdlc/lib/adapters.js";
import { buildBrief, failedChecks } from "../mods/sdlc/lib/brief.js";
import { layoutGraph, zoomAt, fit } from "../mods/sdlc/lib/graph.js";
import { taskOverview } from "../mods/sdlc/lib/markdown.js";
import { SCAN, parseScan, CHANGES, parseChanges, CODE_SUM } from "../mods/sdlc/lib/scan.js";

const NOW = 10_000_000;
const make = (kinds = ["plan", "code", "review"]) =>
  m.newTask({ title: "Add login rate limit", folders: [{ label: "api", path: "/r/api" }], phases: phasesFrom(kinds) }, new Date(2026, 11, 23), "abcd2345");
const term = (task, phase, n, extra) => ({ address: "t1", state: "live", labels: { [m.labelKey(task.id, phase)]: String(n) }, status: null, program: { shell: false }, ...extra });
const state = (task, id, ctx) => m.phaseView(task, m.phaseOf(task, id), { now: NOW, ...ctx }).state;

describe("model", () => {
  test("names and ids", () => {
    expect(m.slug("Café: Fix  login!!")).toBe("cafe-fix-login");
    expect(m.slug("日本")).toBe("untitled");
    expect(m.uuid()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(make().dir).toBe("2026-12-23-add-login-rate-limit-abcd");
  });
  test("every preset uses known kinds; repeats get their own id", () => {
    for (const p of Object.values(PRESETS)) expect(p.phases.every((k) => KINDS[k])).toBe(true);
    expect(phasesFrom(["code", "code", "nope"]).map((p) => p.id)).toEqual(["code", "code-2"]);
  });
  test("damaged, old and newer files are reported, never thrown", () => {
    expect(m.parseDoc("{", "task").error).toBeTruthy();
    expect(m.parseDoc("[]", "task").error).toBeTruthy();
    expect(m.parseDoc('{"version":99,"folders":[]}', "task").error).toContain("newer");
    expect(m.parseDoc('{"id":"a","title":"b","folders":[],"phases":[{"id":"x"}]}', "task").error).toBe("damaged phases");
    expect(m.parseDoc(m.serialize(make()), "task").doc.id).toBe("abcd2345");
    expect(m.parseDoc('{"name":"x","folders":[]}', "project").doc.personas).toEqual({});
  });
  test("a phase from ready to approved", () => {
    const t = make();
    expect(state(t, "plan")).toBe("ready");
    expect(state(t, "code")).toBe("locked");
    const run = m.addRun(t, "plan", { startedAt: NOW - 60_000, agent: "claude" });
    expect(run.output).toBe("01-plan.md");
    const sums = { "01-plan.md": "1-10" };
    expect(state(t, "plan", { terminals: [term(t, "plan", 1, { status: "working" })], sums })).toBe("running");
    expect(state(t, "plan", { terminals: [term(t, "plan", 1, { status: "blocked" })], sums })).toBe("needs_you");
    expect(state(t, "plan", { terminals: [term(t, "plan", 1, { status: "idle" })] })).toBe("no_output");
    expect(state(t, "plan", { sums })).toBe("review");
    m.approve(t, "plan", sums, NOW);
    expect(state(t, "plan", { sums })).toBe("approved");
    expect(state(t, "code", { sums })).toBe("ready");
  });
  test("agents without status, starting agents and lost terminals", () => {
    const t = make();
    m.addRun(t, "plan", { startedAt: NOW - 60_000 });
    expect(m.phaseView(t, t.phases[0], { now: NOW, terminals: [term(t, "plan", 1)] })).toMatchObject({ state: "running", silent: true });
    expect(state(t, "plan", { terminals: [term(t, "plan", 1)], sums: { "01-plan.md": "1-1" } })).toBe("review");
    expect(state(t, "plan", { terminals: [term(t, "plan", 1, { program: { shell: true } })] })).toBe("no_output");
    expect(state(t, "plan", {})).toBe("no_output");
    expect(state(t, "plan", { offline: true })).toBe("running");
    t.phases[0].runs[0].startedAt = NOW - 1000;
    expect(state(t, "plan", { terminals: [term(t, "plan", 1, { status: "idle" })] })).toBe("running");
  });
  test("an agent that should report its status but doesn't is waiting for you", () => {
    const t = make(), silent = { terminals: [term(t, "plan", 1)] }, run = m.addRun(t, "plan", { agent: "claude", startedAt: NOW - 20_000 });
    expect(state(t, "plan", silent)).toBe("needs_you");
    expect(state(t, "plan", { ...silent, now: NOW - 10_000 })).toBe("running");
    expect(state(t, "plan", { ...silent, sums: { "01-plan.md": "p" } })).toBe("review");
    run.attached = true;
    expect(state(t, "plan", silent)).toBe("running");
    Object.assign(run, { attached: false, agent: "gemini" });
    expect(state(t, "plan", silent)).toBe("running");
  });
  test("a sent-back task shows the phase being redone, not the old review", () => {
    const t = make(["code", "review"]), sums = { "01-code.md": "c", "02-review.md": "r" };
    m.addRun(t, "code", {}); m.approve(t, "code", sums);
    m.addRun(t, "review", { inputs: m.inputsFor(t, "review", sums) });
    expect(m.taskState(t, { sums })).toBe("review");
    m.addRun(t, "code", { startedAt: NOW }, { phase: "review", run: 1 });
    expect(m.taskState(t, { sums, now: NOW, terminals: [term(t, "code", 2, { status: "working" })] })).toBe("running");
    m.approve(t, "code", sums);
    expect(m.taskState(t, { sums, now: NOW })).toBe("review");
  });
  test("a reused address is not mistaken for the run", () => {
    const t = make(), run = m.addRun(t, "plan", { terminal: "t1" });
    expect(m.terminalOf(t, t.phases[0], run, [{ address: "t1", state: "live", labels: {} }])).toBeNull();
    const quit = term(t, "plan", 1, { address: "t1", program: { shell: true } }), again = term(t, "plan", 1, { address: "t2" });
    expect(m.terminalOf(t, t.phases[0], run, [quit, again]).address).toBe("t2");
    expect(m.terminalOf(t, t.phases[0], run, [quit]).address).toBe("t1");
  });
  test("send back reopens the phases between and marks the review outdated", () => {
    const t = make(), sums = { "01-plan.md": "p", "02-code.md": "c", "03-review.md": "r" };
    for (const id of ["plan", "code"]) { m.addRun(t, id, { inputs: m.inputsFor(t, id, sums) }); m.approve(t, id, sums); }
    m.addRun(t, "review", { inputs: m.inputsFor(t, "review", sums) });
    expect(m.outdated(t, t.phases[2], sums)).toBe(false);
    const again = m.addRun(t, "code", {}, { phase: "review", run: 1 });
    expect(again.output).toBe("02-code.run2.md");
    expect(t.phases[1].state).toBe("open");
    expect(m.outdated(t, t.phases[2], sums)).toBe(true);
    expect(layoutGraph(t.phases).edges.filter((e) => e.kind === "back")).toHaveLength(1);
  });
  test("editing an approved output marks later phases outdated", () => {
    const t = make(), sums = { "01-plan.md": "p" };
    m.addRun(t, "plan", {}); m.approve(t, "plan", sums);
    m.addRun(t, "code", { inputs: m.inputsFor(t, "code", sums) });
    expect(m.outdated(t, t.phases[1], { "01-plan.md": "edited" })).toBe(true);
  });
  test("task state, search and stale checks", () => {
    const t = make(["plan"]);
    expect(m.taskState(t, {})).toBe("ready");
    m.addRun(t, "plan", { agent: "codex", checks: [{ folder: "/r/api", state: "passed", codeSum: "1" }] });
    expect(m.matches("LOGIN codex", t, { name: "shop" })).toBe(true);
    expect(m.matches("login other", t, { name: "shop" })).toBe(false);
    expect(m.checksOf(t.phases[0].runs[0], { "/r/api": "2" })[0].stale).toBe(true);
    m.approve(t, "plan", {});
    expect(m.taskState(t, {})).toBe("done");
  });
});

describe("personas and agents", () => {
  const p = parsePersona("rev", '---\nname: Careful: reviewer\nphases: [review, test]\nagent: codex\nmodel:\naccess: read-only\n---\nBody\n---\nmore');
  test("round trip", () => {
    expect(p).toMatchObject({ name: "Careful: reviewer", phases: ["review", "test"], agent: "codex", model: null, access: "read-only", body: "Body\n---\nmore" });
    expect(parsePersona("rev", personaText(p))).toEqual(p);
    expect(parsePersona("x", "just text").body).toBe("just text");
  });
  test("pick, then project, then global, then first match", () => {
    const all = ["a", "b", "c", "d"].map((id) => ({ id, phases: id === "d" ? ["review"] : [] }));
    const o = { pick: "a", project: { review: "b" }, global: { review: "c" } };
    expect(choosePersona("review", all, o).id).toBe("a");
    expect(choosePersona("review", all, { ...o, pick: null }).id).toBe("b");
    expect(choosePersona("review", all, { global: o.global }).id).toBe("c");
    expect(choosePersona("review", all, { project: { review: "deleted" } }).id).toBe("d");
  });
  test("a missing preferred agent is not swapped silently", () => {
    expect(chooseAgent(p, [{ key: "claude", installed: true }, { key: "codex", installed: false }])).toBeNull();
  });
  test("argv", () => {
    const o = { dirs: ["/s/t"], folders: ["/r/api"], taskDir: "/s/t", sessionId: "u", model: null, readOnly: false };
    expect(launchArgv({ key: "claude", run: ["claude"] }, o)).toEqual(["claude", "--allowedTools", "Read(//s/t/**)", "Edit(//s/t/**)", "--session-id", "u"]);
    expect(launchArgv({ key: "claude", run: ["claude"] }, { ...o, dirs: ["/s/t", "/r/web"] })).toEqual(["claude", "--allowedTools", "Read(//s/t/**)", "Edit(//s/t/**)", "--add-dir", "/r/web", "--session-id", "u"]);
    expect(launchArgv({ key: "codex", run: ["codex"] }, o)).toEqual(["codex", "--sandbox", "workspace-write", "--add-dir", "/s/t"]);
    expect(launchArgv({ key: "claude", run: ["claude"] }, { ...o, readOnly: true })).toContain("Edit(//r/api/**)");
    expect(launchArgv({ key: "codex", run: ["codex"] }, { ...o, readOnly: true })).toEqual(["codex", "--sandbox", "workspace-write", "-C", "/s/t"]);
    expect(launchArgv({ key: "cursor", run: ["agent"] }, o)).toEqual(["agent", "--add-dir", "/s/t", "--resume", "u"]);
    expect(launchArgv({ key: "cursor", run: ["agent"] }, { ...o, sessionId: null })).toEqual(["agent", "--add-dir", "/s/t"]);
    expect(launchArgv({ key: "gemini", run: ["gemini"] }, o)).toEqual(["gemini"]);
    expect(resumeArgv({ key: "claude", run: ["claude"] }, "u", ["/s/t"]).slice(-2)).toEqual(["--resume", "u"]);
    expect(resumeArgv({ key: "cursor", run: ["agent"] }, "u", ["/s/t"])).toEqual(["agent", "--add-dir", "/s/t", "--resume", "u"]);
    expect(resumeArgv({ key: "gemini", run: ["gemini"] }, "u", [])).toBeNull();
    expect(adapterFor("cursor").idFrom("14af4f1f-89c2-4a9a-9c70-9bf9a8c1e94f\n")).toBe("14af4f1f-89c2-4a9a-9c70-9bf9a8c1e94f");
    expect(adapterFor("codex").sessionFrom("/x/rollout-2026-12-23T00-00-00-8051cc6a-96b6-421a-ad6d-c5fa26078cc4.jsonl\n")).toBe("8051cc6a-96b6-421a-ad6d-c5fa26078cc4");
  });
  test("suggestions keep only known phases", () => {
    const kinds = Object.keys(KINDS);
    expect(parseSuggestion('{"structured_output":{"phases":["plan","hack","code"],"reason":"r"}}', kinds)).toEqual({ phases: ["plan", "code"], reason: "r" });
    expect(parseSuggestion('{"result":"{\\"phases\\":[\\"docs\\"]}"}', kinds).phases).toEqual(["docs"]);
    expect(parseSuggestion("log line\n{\"phases\":[\"code\"],\"reason\":\"x\"}", kinds).phases).toEqual(["code"]);
    expect(parseSuggestion("no idea", kinds)).toBeNull();
  });
});

test("running a phase again passes on its last result and failed checks", () => {
  const t = make(["code"]), last = m.addRun(t, "code", { checks: [{ state: "failed", command: "bun test", folder: "/r/api", tail: "boom" }, { state: "passed", command: "lint", folder: "/r/api" }] });
  const text = buildBrief({ task: t, phase: t.phases[0], run: m.addRun(t, "code", {}), taskDir: "/s/x", folders: [], inputs: [], before: { output: last.output, checks: failedChecks(last) } });
  expect(text).toContain("/s/x/01-code.md");
  expect(text).toContain("boom");
  expect(text).not.toContain("`lint`");
  expect(failedChecks(null, undefined)).toBe("");
});
test("the brief names every input, folder and the output", () => {
  const t = make(), run = m.addRun(t, "code", {});
  const text = buildBrief({ task: t, phase: t.phases[1], run, project: { context: ["CLAUDE.md"] }, notes: "Use pnpm", persona: { name: "Dev", body: "Be exact", access: "write" }, taskDir: "/s/t",
    folders: [{ label: "api", path: "/r/api", test: "bun test" }], inputs: [{ title: "Plan", output: "01-plan.md" }], back: { title: "Review", output: "03-review.md", note: "Fix it", checks: "boom" } });
  for (const s of ["/s/t/01-plan.md", "/s/t/02-code.md", "/r/api", "bun test", "CLAUDE.md", "Use pnpm", "Be exact", "/s/t/03-review.md", "Fix it", "boom"]) expect(text).toContain(s);
  expect(text).not.toContain("## Limits");
});

test("graph geometry", () => {
  const g = layoutGraph(phasesFrom(["plan", "code"]));
  expect(g.edges).toHaveLength(1);
  const v = zoomAt({ x: 0, y: 0, zoom: 1 }, { x: 100, y: 50 }, 1.2);
  expect((100 - v.x) / v.zoom).toBeCloseTo(100);
  expect(fit(g, { width: 200, height: 400 }).zoom).toBe(0.5);
  expect(layoutGraph([]).width).toBe(0);
});

test("overview quotes titles and links outputs", () => {
  const t = make(); t.title = 'Say "hi": now'; m.addRun(t, "plan", { agent: "claude" });
  expect(taskOverview(t, { name: "x" })).toContain('title: "Say \\"hi\\": now"');
  expect(taskOverview(t, { name: "x" })).toContain("[[01-plan]]");
});

describe("shell scripts, run for real", () => {
  const sh = (script, args = [], cwd) => spawnSync("sh", ["-c", script, "sh", ...args], { cwd, encoding: "utf8" });
  test("scan reads projects, tasks and non-empty outputs", () => {
    const root = mkdtempSync(tmpdir() + "/sdlc-"), dir = `${root}/my app/2026 task`;
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${root}/my app/project.json`, '{"name":"x"}');
    writeFileSync(`${dir}/task.json`, '{"a":1}\n');
    writeFileSync(`${dir}/01-plan.md`, "hello"); writeFileSync(`${dir}/02-code.md`, "");
    const all = parseScan(sh(SCAN, [root, ""]).stdout);
    expect(all.files["my app/2026 task/task.json"]).toBe('{"a":1}\n');
    expect(Object.keys(all.sums)).toEqual(["my app/2026 task/01-plan.md"]);
    const one = parseScan(sh(SCAN, [root, "my app/2026 task"]).stdout);
    expect(one.sums).toEqual(all.sums);
    expect(parseScan(sh(SCAN, [root + "/none", ""]).stdout)).toEqual({ files: {}, sums: {} });
  });
  test("git changes and code sum", () => {
    const repo = mkdtempSync(tmpdir() + "/sdlc-git-");
    const git = (...a) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: repo, encoding: "utf8" });
    git("init", "-q"); writeFileSync(`${repo}/a.txt`, "1\n"); git("add", "."); git("commit", "-qm", "a");
    const base = git("rev-parse", "HEAD").stdout.trim(), before = sh(CODE_SUM, [], repo).stdout;
    expect(parseChanges(sh(CHANGES, [base], repo).stdout).files).toEqual([]);
    writeFileSync(`${repo}/a.txt`, "1\n2\n"); writeFileSync(`${repo}/new file.txt`, "x");
    const c = parseChanges(sh(CHANGES, [base], repo).stdout);
    expect(c.files.map((f) => f.path)).toEqual(["a.txt", "new file.txt"]);
    expect(c.add).toBe(1);
    expect(sh(CODE_SUM, [], repo).stdout).not.toBe(before);
    expect(sh(CHANGES, ["x"], tmpdir()).status).toBe(3);
  });
});
