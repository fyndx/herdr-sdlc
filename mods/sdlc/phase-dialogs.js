// The decisions about a phase: start it, attach a session, approve it, send it back; and archiving a task.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, props, shared, terminals, spaces, checking } from "herdr";
import { Part, agentIcon, agentsOn, button, chip, hint, label, refreshAgents, wrap } from "./ui.js";
import { contextOf, personas, projectBy, taskBy, updateTask } from "./store.js";
import { checksOf, lastRun, outdated, phaseOf, phaseView } from "./lib/model.js";
import { chooseAgent, choosePersona } from "./lib/persona.js";
import { readOnlyNote } from "./lib/adapters.js";
import { failedChecks } from "./lib/brief.js";
import { approvePhase, attach, changesOf, codeSum, removeWorktrees, startPhase, writesCode } from "./launch.js";

class PhasePart extends Part {
  init(cx) { this.item = taskBy(props()?.task); this.phase = this.item && phaseOf(this.item.doc, props()?.phase); this.setup?.(cx); }
  gone(title) { return this.frame(title, [hint("That task or phase is no longer there.")], [], { cancel: "Close" }); }
}

/** Choosing who does a phase: a persona, and the agent that plays it. */
class Who extends PhasePart {
  who(cx, phase) {
    this.for = phase;
    this.persona = phase && choosePersona(phase.kind, personas(), { project: projectBy(this.item.projectKey)?.doc.personas, global: shared("sdlc.personas") ?? {} });
    this.pickAgent();
    if (checking() || !this.item) return;
    cx.spawn(async (cx) => { try { await refreshAgents(this.item.machine); if (!this.touched) this.pickAgent(); } catch { this.error = "Could not check which agents are installed."; } cx.notify(); });
  }
  pickAgent() { this.agent = this.item && chooseAgent(this.persona, agentsOn(this.item.machine)); }
  whoFields() {
    const on = this.item.machine, installed = agentsOn(on).filter((a) => a.installed), wanted = this.persona?.agent;
    return [
      label("Persona"),
      wrap().children(personas().map((p) => chip(`persona-${p.id}`, p.name, p.id === this.persona?.id, (_e, cx) => { this.persona = p; this.touched = false; this.pickAgent(); cx.notify(); }))).child(chip("persona-none", "None", !this.persona, (_e, cx) => { this.persona = null; cx.notify(); })),
      this.persona && div().p(9).rounded(7).bg(theme().raised).text_size(11.5).text_color(theme().muted).max_h(110).id("persona-body").overflow_y_scroll().child(this.persona.body),
      label("Agent", on ? `installed on ${on}` : "installed on this Mac"),
      wrap().children(installed.map((a) => chip(`agent-${a.key}`, a.name, a.key === this.agent?.key, (_e, cx) => { this.agent = a; this.touched = true; cx.notify(); }, agentIcon(a.key, on, 13)))),
      !installed.length && hint("No agents found there yet."),
      !this.agent && wanted && installed.length > 0 && hint(`${this.persona.name} prefers ${wanted}, which is not installed there. Choose another.`),
      this.persona?.access === "read-only" && this.agent && hint(readOnlyNote(this.agent.key)),
    ];
  }
}

export class Start extends Who {
  setup(cx) { this.input("note", "", { placeholder: "Anything this agent should know (optional)", rows: 3 }); this.who(cx, this.phase); }
  render() {
    if (!this.phase) return this.gone("Start");
    const waiting = this.item.doc.phases.slice(0, this.item.doc.phases.indexOf(this.phase)).filter((p) => p.state === "open");
    return this.frame(`Start ${this.phase.title}`, [
      ...this.whoFields(), label("Note"), this.field("note"),
      waiting.length > 0 && div().text_color(theme().blocked).child(`${waiting.map((p) => p.title).join(" and ")} ${waiting.length > 1 ? "are" : "is"} not approved yet.`),
    ], [button("go", "Start", (_e, cx) => this.act(cx, "Starting…", async () => { await startPhase(taskBy(this.item.key), this.phase.id, { persona: this.persona, agent: this.agent, note: this.value("note") }); this.close(); }), { primary: true, enabled: Boolean(this.agent) && !this.busy })]);
  }
}

export class SendBack extends Who {
  setup(cx) {
    this.input("note", "", { placeholder: "What should change? The findings are included either way.", rows: 3 });
    if (!this.phase) return;
    this.earlier = this.item.doc.phases.slice(0, this.item.doc.phases.indexOf(this.phase)).filter((p) => p.state !== "skipped");
    this.who(cx, this.earlier.findLast((p) => p.kind === "code") ?? this.earlier.at(-1));
  }
  send(cx) {
    this.act(cx, "Starting…", async () => {
      const item = taskBy(this.item.key), from = phaseOf(item.doc, this.phase.id), run = lastRun(from), target = lastRun(phaseOf(item.doc, this.for.id));
      await startPhase(item, this.for.id, { persona: this.persona, agent: this.agent, back: { phase: from.id, title: from.title, run: run?.n ?? null, output: run && item.sums[run.output] ? run.output : null, note: this.value("note"), checks: failedChecks(run, target) } });
      this.close();
    });
  }
  render() {
    if (!this.phase || !this.for) return this.gone("Send back");
    return this.frame(`Send back from ${this.phase.title}`, [
      label("To"), wrap().children(this.earlier.map((p) => chip(`to-${p.id}`, p.title, p.id === this.for.id, (_e, cx) => { this.touched = false; this.who(cx, p); cx.notify(); }))),
      hint("Starts a new run there. Phases in between open again, and earlier results are kept."),
      label("What to fix"), this.field("note"), ...this.whoFields(),
    ], [button("send", "Send back", (_e, cx) => this.send(cx), { primary: true, enabled: Boolean(this.agent) && !this.busy })]);
  }
}

export class Attach extends PhasePart {
  render(cx) {
    if (!this.phase) return this.gone("Attach session");
    const t = theme(), names = new Map(spaces().flatMap((s) => s.tabs.map((x) => [x.id, `${s.name} / ${x.name}`])));
    const list = terminals().filter((x) => x.state !== "finished" && x.status && (x.address.includes("/") ? x.address.split("/")[0] : null) === this.item.machine);
    return this.frame(`Attach a session to ${this.phase.title}`, [
      hint(`Agents running on ${this.item.machine ?? "this Mac"}. Attaching only links it; the agent is not told anything.`),
      ...list.map((x) => h_flex().id(`at-${x.address}`).min_h(42).px(10).gap(9).items_center().rounded(7).bg(this.pick === x.address ? t.selected : t.raised).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { this.pick = x.address; cx.notify(); })
        .child(agentIcon(x.program?.key, this.item.machine)).child(v_flex().flex_1().min_w(0).child(div().truncate().child(x.title || x.program?.name || x.address)).child(div().truncate().text_size(11).text_color(t.dim).child(`${names.get(x.labels?.["herdr.tab"]) ?? x.address} · ${x.cwd ?? ""}`)))
        .child(div().text_size(11).text_color(t.muted).child(x.status))),
      !list.length && hint("None are running."),
    ], [button("attach", "Attach", (_e, cx) => this.act(cx, "Linking…", async () => { const x = terminals().find((y) => y.address === this.pick); if (!x) throw new Error("That session has ended."); await attach(taskBy(this.item.key), this.phase.id, x); this.close(); }), { primary: true, enabled: Boolean(this.pick) && !this.busy })]);
  }
}

export class Approve extends PhasePart {
  setup(cx) {
    const r = this.phase && lastRun(this.phase);
    if (checking() || !r || !writesCode(this.phase)) { this.ready = true; return; }
    cx.spawn(async (cx) => {
      try { this.changes = await changesOf(this.item, r); this.sums = {}; for (const c of r.checks ?? []) this.sums[c.folder] ??= await codeSum(c.folder, this.item.machine); } catch { this.unknown = true; }
      this.ready = true; cx.notify();
    });
  }
  render() {
    if (!this.phase) return this.gone("Approve");
    const t = theme(), item = taskBy(this.item.key) ?? this.item, phase = phaseOf(item.doc, this.phase.id), v = phaseView(item.doc, phase, contextOf(item)), checks = checksOf(v.run, this.sums), warn = [];
    if (outdated(item.doc, phase, item.sums)) warn.push("An earlier phase changed after this run read it.");
    if (!v.hasOutput) warn.push("There is no written result to hand to the next phase.");
    for (const c of checks) {
      if (c.state === "failed" || c.state === "lost") warn.push(`${c.name} ${c.state === "lost" ? "has no result" : "failed"}${c.label ? ` in ${c.label}` : ""}.`);
      else if (c.state === "running") warn.push(`${c.name} is still running.`);
      else if (c.stale) warn.push(`${c.name} passed, but the code has changed since.`);
    }
    if (this.unknown) warn.push("Could not read the current changes.");
    const files = this.changes?.reduce((n, c) => n + c.files.length, 0), next = item.doc.phases[item.doc.phases.indexOf(phase) + 1];
    return this.frame(`Approve ${phase.title}?`, [
      hint(next ? `${next.title} can start after this, and reads this result.` : "This is the last phase, so the task will be done."),
      files !== undefined && div().child(`${files} changed file${files === 1 ? "" : "s"}.`),
      checks.length > 0 && !warn.length && div().text_color(t.ansi2).child("All checks pass."),
      ...warn.map((w) => div().text_color(t.blocked).child(w)),
    ], [button("yes", warn.length ? "Approve anyway" : "Approve", (_e, cx) => this.act(cx, "Saving…", async () => { await approvePhase(taskBy(item.key), phase.id, this.changes); this.close(); }), { primary: true, enabled: this.ready && !this.busy })]);
  }
}

export class Archive extends PhasePart {
  save(archived, cx, remove = false) {
    this.act(cx, "Saving…", async () => {
      if (remove) await removeWorktrees(taskBy(this.item.key));
      await updateTask(taskBy(this.item.key), (doc) => { doc.archived = archived; });
      this.close();
    });
  }
  render() {
    const item = taskBy(this.item?.key);
    if (!item) return this.gone("Archive");
    if (item.doc.archived) return this.frame("Unarchive this task?", [hint(item.doc.title)], [button("un", "Unarchive", (_e, cx) => this.save(false, cx), { primary: true })]);
    const trees = item.doc.worktrees.length > 0;
    return this.frame("Archive this task?", [
      div().child(item.doc.title), hint("It leaves the list. Its files stay, and its sessions keep running."),
      trees && hint("Removing the worktree keeps the branch. Git refuses if there is uncommitted work, and then nothing is archived."),
    ], [trees && button("tree", "Archive and remove worktree", (_e, cx) => this.save(true, cx, true), { enabled: !this.busy }), button("yes", "Archive", (_e, cx) => this.save(true, cx), { primary: true, enabled: !this.busy })]);
  }
}
