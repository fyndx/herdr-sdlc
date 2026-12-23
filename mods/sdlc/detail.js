// One phase in full: its sessions, output, code changes and checks, and what you can do with it.
import { div } from "gpui-kit";
import { h_flex, v_flex, TextView } from "gpui-base";
import { theme, shared, run, checking } from "herdr";
import { Part, STATES, agentIcon, agentName, badge, button, chip, dialog, glyph, hint, stateColor, stateText } from "./ui.js";
import { contextOf, message, readOutput, selected, taskBy, updateTask } from "./store.js";
import { checksOf, phaseOf, phaseView, setSkipped, terminalOf } from "./lib/model.js";
import { askForOutput, changesOf, checkable, codeSum, openSession, runChecks, writesCode } from "./launch.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const time = (ms) => { if (!ms) return ""; const d = new Date(ms); return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

export class Detail extends Part {
  init() { this.tab = "output"; this.texts = {}; this.sums = {}; }

  /** Loads what is on show, once per version of it. */
  fetch(item, r, v, cx) {
    if (checking() || !r) return;
    const file = this.tab === "brief" ? r.brief : r.output, stamp = `${item.key}/${file}/${item.sums[file]}`;
    if (["brief", "output"].includes(this.tab) && this.texts.stamp !== stamp) {
      this.texts = { stamp };
      cx.spawn(async (cx) => {
        let text;
        try { text = await readOutput(item, file); } catch (e) { text = `Could not read it: ${message(e)}`; }
        if (this.texts.stamp === stamp) { this.texts = { stamp, text }; cx.notify(); }
      });
    }
    const code = `${item.key}/${r.n}/${v.state}/${this.tab}/${r.checks?.map((c) => c.state)}`;
    if (["changes", "checks"].includes(this.tab) && this.code?.stamp !== code) {
      this.code = { ...this.code, stamp: code };
      cx.spawn(async (cx) => {
        try {
          const list = r.changes ?? await changesOf(item, r), sums = {};
          for (const c of r.checks ?? []) sums[c.folder] ??= await codeSum(c.folder, item.machine);
          if (this.code.stamp === code) { this.code = { stamp: code, list, sums }; cx.notify(); }
        } catch (e) { this.code = { stamp: code, problem: message(e) }; cx.notify(); }
      });
    }
  }

  render(cx) {
    const t = theme(), chosen = selected(), item = (shared("sdlc.tick"), taskBy(chosen.task)), phase = item && !item.error && phaseOf(item.doc, chosen.phase);
    const root = v_flex().id("sdlc-detail-view").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12.5);
    if (!phase) return root.items_center().justify_center().child(hint("Choose a phase on the canvas."));
    const place = `${item.key}/${phase.id}`;
    if (this.place !== place) { this.place = place; this.pick = null; this.tab = "output"; this.error = null; }
    const v = phaseView(item.doc, phase, contextOf(item)), latest = v.run, r = phase.runs.find((x) => x.n === this.pick) ?? latest, old = r !== latest;
    this.fetch(item, r, v, cx);
    const tabs = [["output", "Output"], ["brief", "Brief"], ...(writesCode(phase) ? [["changes", "Changes"], ["checks", "Checks"]] : [])];

    return root
      .child(h_flex().flex_none().h(46).px(14).gap(7).items_center().border_b(1).border_color(t.border)
        .child(glyph(v.state, 13)).child(div().min_w(0).truncate().text_size(14).font_semibold().child(phase.title)).child(div().flex_none().text_size(11.5).text_color(stateColor(v.state)).child(stateText(v)))
        .child(div().flex_1()).child(button("close-detail", "Close", () => run("layout.hide", { id: "sdlc-detail" }), { small: true })))
      .child(v_flex().flex_none().px(14).py(10).gap(8).border_b(1).border_color(t.border)
        .when(phase.runs.length > 1, (el) => el.child(h_flex().flex_wrap().gap(5).children(phase.runs.map((x) => chip(`run-${x.n}`, `Run ${x.n}`, x === r, (_e, cx) => { this.pick = x.n; cx.notify(); })))))
        .when(Boolean(r), (el) => el.child(h_flex().gap(6).items_center().text_color(t.muted).child(agentIcon(r.agent, item.machine)).child(div().min_w(0).truncate().child([agentName(r.agent, item.machine), r.persona, time(r.startedAt)].filter(Boolean).join(" · ")))))
        .when(Boolean(r?.sentBackFrom), (el) => el.child(hint(`Sent back from ${phaseOf(item.doc, r.sentBackFrom.phase)?.title ?? "a later phase"}${r.sentBackFrom.note ? `: ${r.sentBackFrom.note}` : ""}`)))
        .when(v.outdated && !old, (el) => el.child(div().text_color(t.blocked).child("An earlier phase changed after this run read it. Run it again to use the latest.")))
        .when(Boolean(r?.launchError), (el) => el.child(div().text_color(t.blocked).child(r.launchError)))
        .when(!v.offline && !item.doc.archived, (el) => el.child(h_flex().flex_wrap().gap(6).children(old ? this.oldActions(item, phase, r) : this.actions(item, phase, v))))
        .when(v.offline, (el) => el.child(hint(`${item.machine} is offline. Agents there keep running.`)))
        .when(Boolean(this.busy || this.error), (el) => el.child(div().text_color(this.busy ? t.muted : t.blocked).child(this.busy ?? this.error))))
      .when(Boolean(r), (el) => el.child(h_flex().flex_none().px(14).py(8).gap(5).children(tabs.map(([id, text]) => chip(`tab-${id}`, text, this.tab === id, (_e, cx) => { this.tab = id; cx.notify(); }))))
        .child(div().flex_1().min_h(0).child(v_flex().id(`body-${this.tab}`).size_full().px(14).pb(16).gap(8).overflow_y_scrollbar().children(this.body(item, r, v, old, t)))))
      .when(!r, (el) => el.child(div().p(14).child(hint(v.state === "locked" ? "Earlier phases come first. Approve or skip them, or start this one anyway." : "Not started yet."))));
  }

  body(item, r, v, old, t) {
    if (this.tab === "changes") {
      if (this.code?.problem) return [div().text_color(t.blocked).child(this.code.problem)];
      const list = r.changes ?? this.code?.list;
      if (!list) return [hint("Reading changes…")];
      if (!list.length) return [hint(r.attached ? "Changes are not tracked for an attached session." : "Not a git folder, so there is nothing to compare.")];
      return list.flatMap((c) => [
        h_flex().gap(8).items_center().child(div().font_medium().child(c.label)).child(hint(`${c.files.length} files`)).child(div().text_size(11.5).text_color(t.ansi2).child(`+${c.add}`)).child(div().text_size(11.5).text_color(t.ansi1).child(`−${c.del}`)),
        ...c.files.slice(0, 200).map((f) => h_flex().gap(8).text_size(12).text_color(t.muted).child(div().flex_1().min_w(0).truncate().child(f.path)).child(div().flex_none().text_color(t.dim).child(f.fresh ? "new" : `+${f.add} −${f.del}`))),
        ...(c.files.length > 200 ? [hint(`and ${c.files.length - 200} more`)] : []),
      ]);
    }
    if (this.tab === "checks") {
      const checks = checksOf(r, this.code?.sums), color = { passed: t.ansi2, failed: t.blocked, lost: t.blocked, running: t.working };
      return [
        hint(checkable(item) ? "Run by Herdr with your project's commands." : "Add test or lint commands in the project's settings to check changes here."),
        ...checks.flatMap((c) => [
          h_flex().gap(8).items_center().child(div().text_color(color[c.state]).font_medium().child(c.state)).child(div().flex_1().min_w(0).truncate().child([c.label, c.name].filter(Boolean).join(" · "))).when(c.stale, (el) => el.child(badge("code changed since", t.blocked)))
            .when(c.state === "running", (el) => el.child(button(`peek-${c.terminal}`, "Watch", () => run("terminal.peek", { terminal: c.terminal }), { small: true }))),
          hint(c.command),
          ...(c.tail && c.state !== "passed" ? [div().p(8).rounded(6).bg(t.surface).border_1().border_color(t.border).font_family("JetBrains Mono").text_size(11).text_color(t.muted).child(c.tail)] : []),
        ]),
      ];
    }
    const text = this.texts.text;
    if (text === undefined) return [hint("Reading…")];
    if (!text) return [hint(this.tab === "brief" ? (r.attached ? "This session was attached, so it has no brief." : "No brief.") : v.state === "running" && !old ? "The agent has not written its result yet." : "This run left no result.")];
    return [TextView.markdown(`md-${this.texts.stamp}`, text).raw_html(false).selectable(true), hint(`${item.dir}/${this.tab === "brief" ? r.brief : r.output}`)];
  }

  session(item, phase, r) { return button("open", "Open session", (_e, cx) => this.act(cx, "Opening…", () => openSession(item, phase, r))); }
  oldActions(item, phase, r) { return r.launchError ? [] : [this.session(item, phase, r)]; }

  actions(item, phase, v) {
    const open = (part, w, h) => () => dialog(part, { task: item.key, phase: phase.id }, w, h), r = v.run, out = [];
    const save = (busy, change) => (_e, cx) => this.act(cx, busy, () => updateTask(item, change));
    const start = (text, primary) => button("start", text, open("start", 560, 560), { primary });
    const first = item.doc.phases[0].id === phase.id;
    if (v.state === "ready" || v.state === "locked") out.push(start(v.state === "locked" ? "Start anyway" : "Start", v.state === "ready"), button("attach", "Attach session", open("attach", 520, 420)), button("skip", "Skip", save("Saving…", (d) => setSkipped(d, phase.id, true))));
    if (v.state === "skipped") return [button("unskip", "Bring back", save("Saving…", (d) => setSkipped(d, phase.id, false)))];
    if (!r) return out;
    if (v.state === "review") out.push(button("approve", "Approve", open("approve", 500, 360), { primary: !v.outdated }));
    if (v.state === "no_output") {
      if (terminalOf(item.doc, phase, r, shared("sdlc.tick") && contextOf(item).terminals)?.status) out.push(button("ask", "Ask for output", (_e, cx) => this.act(cx, "Asking…", () => askForOutput(item, r, v.terminal)), { primary: true }));
      out.push(button("mark", "Mark done", save("Saving…", (d) => { phaseOf(d, phase.id).runs.at(-1).markedDone = true; })));
    }
    if (!r.launchError) out.push(this.session(item, phase, r));
    if (["review", "approved"].includes(v.state) && !first) out.push(button("back", "Send back", open("send-back", 540, 480)));
    if (writesCode(phase) && checkable(item) && ["review", "approved", "no_output"].includes(v.state)) out.push(button("checks", "Run checks", (_e, cx) => { this.tab = "checks"; this.act(cx, "Starting checks…", () => runChecks(item, phase.id)); }));
    if (!["running", "needs_you"].includes(v.state)) out.push(start(r.launchError ? "Try again" : "Run again", v.outdated || Boolean(r.launchError)));
    if (v.state !== "approved") out.push(button("attach", "Attach session", open("attach", 520, 420)));
    return out;
  }
}
