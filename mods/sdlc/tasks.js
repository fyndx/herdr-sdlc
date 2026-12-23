// The sidebar: every project and task, searchable. It is always on screen, so it also keeps the data fresh.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, shared, setShared, run, terminals, window, watchFolder, nextCommand, checking } from "herdr";
import { Part, button, chip, dialog, glyph, badge, hint, STATES, refreshAgents } from "./ui.js";
import { allProjects, allTasks, bump, contextOf, isOffline, load, loadAll, loadPersonas, machineNames, machineState, projectBy, select, selected, taskBy } from "./store.js";
import { lastRun, matches, phaseView, taskState, wantsYou } from "./lib/model.js";
import { checkable, hasRunningChecks, runChecks, settleChecks } from "./launch.js";

const FILTERS = [["active", "Active"], ["you", "Needs you"], ["archived", "Archived"]];
const autoStarted = new Set();

export class Tasks extends Part {
  init(cx) {
    this.filter = "active"; this.folded = {}; this.seen = "";
    this.input("search", "", { placeholder: "Search tasks, sessions, projects" });
    if (checking()) return;
    this.beat = 0;
    cx.spawn(async () => { await loadPersonas().catch(() => {}); await loadAll(); await refreshAgents(null).catch(() => {}); bump(); });
    cx.spawn(async () => { for (;;) this.command(await nextCommand()); });
    cx.spawn(async (cx) => {
      for (;;) {
        const root = machineState(null)?.root;
        // A folder that doesn't exist yet can't be watched; the timer finds it once it does.
        try { if (!root) throw 0; await watchFolder(root); await cx.sleep(150); await load(null); } catch { await cx.sleep(4000); }
      }
    });
    cx.timer.every(5000, (cx) => this.tick(cx));
  }

  command(name) {
    if (name === "new-task") dialog("new-task", {}, 620, 640);
    else if (name === "new-project") dialog("project", {}, 640, 660);
    else if (name === "settings") dialog("settings", {}, 600, 620);
    else if (name === "personas") dialog("personas", {}, 760, 600);
  }

  tick(cx) {
    this.beat += 1;
    // Behind another window it only slows down: checks still have to start and be recorded.
    if (this.ticking || (window()?.visible === false && this.beat % 6)) return;
    this.ticking = true;
    cx.spawn(async () => {
      try {
        if (this.beat % 12 === 0) await loadAll();
        else {
          if (this.beat % 6 === 0) await load(null);
          const shown = taskBy(selected().task);
          if (shown?.machine) await load(shown.machine, shown);
        }
        for (const item of allTasks()) {
          if (item.doc.archived || item.error || isOffline(item.machine)) continue;
          if (hasRunningChecks(item)) await settleChecks(item);
          await this.autoCheck(item);
        }
        // A starting agent's grace period ends without any event.
        if (allTasks().some((t) => t.doc.phases.some((p) => Date.now() - (lastRun(p)?.startedAt ?? 0) < 60_000))) bump();
      } catch (e) { console.log("sdlc", String(e)); } finally { this.ticking = false; }
    });
  }

  async autoCheck(item) {
    if (!projectBy(item.projectKey)?.doc.autoChecks || !checkable(item)) return;
    for (const phase of item.doc.phases) {
      const run = lastRun(phase), key = `${item.key}/${phase.id}/${run?.n}`;
      if (phase.kind !== "code" || !run || run.checks?.length || autoStarted.has(key) || phaseView(item.doc, phase, contextOf(item)).state !== "review") continue;
      autoStarted.add(key);
      await runChecks(item, phase.id);
    }
  }

  render(cx) {
    const t = theme();
    shared("sdlc.tick");
    // When one of our agents changes state its files probably did too.
    const now = terminals().filter((x) => Object.keys(x.labels ?? {}).some((k) => k.startsWith("sdlc."))).map((x) => `${x.address}:${x.status}:${x.state}`).join();
    if (now !== this.seen && !checking()) { this.seen = now; cx.spawn(() => loadAll()); }
    const query = this.value("search"), chosen = selected(), projects = allProjects();
    const all = allTasks().map((item) => ({ item, state: item.error ? "failed" : taskState(item.doc, contextOf(item)) }));
    const waiting = all.filter((x) => wantsYou(x.state)).length;
    const show = all.filter(({ item, state }) => matches(query, item.doc, projectBy(item.projectKey)?.doc)
      && (query ? true : this.filter === "archived" ? item.doc.archived : this.filter === "you" ? wantsYou(state) : !item.doc.archived));
    const problems = machineNames().map((on) => [on, machineState(on)]).filter(([, m]) => m?.error);

    return v_flex().id("sdlc-tasks").size_full().min_h(0).bg(t.chrome).text_color(t.foreground).text_size(12.5)
      .child(h_flex().flex_none().px(12).pt(8).pb(6).gap(6).items_center().child(div().flex_1().font_semibold().child("Tasks"))
        .child(button("sdlc-settings", "Settings", () => this.command("settings"), { small: true }))
        .child(button("sdlc-new", "New task", () => this.command(projects.length ? "new-task" : "new-project"), { small: true, primary: true })))
      .child(div().flex_none().px(12).pb(6).child(this.field("search")))
      .child(h_flex().flex_none().px(12).pb(6).gap(5).children(FILTERS.map(([id, text]) => chip(`f-${id}`, id === "you" && waiting ? `${text} ${waiting}` : text, this.filter === id, (_e, cx) => { this.filter = id; cx.notify(); }))))
      .children(problems.map(([on, m]) => div().flex_none().px(12).pb(4).text_size(11).text_color(t.blocked).child(`${on ?? "This Mac"}: ${m.offline ? "offline, showing the last known tasks" : m.error}`)))
      .child(div().flex_1().min_h(0).child(v_flex().id("sdlc-list").size_full().px(6).pb(8).overflow_y_scrollbar()
        .children(projects.flatMap((p) => {
          const rows = show.filter((x) => x.item.projectKey === p.key), folded = this.folded[p.key] && !query;
          if (!rows.length && (query || this.filter !== "active")) return [];
          return [this.projectRow(p, rows.length, folded, t), ...(folded ? [] : rows.map((x) => this.taskRow(x, chosen.task === x.item.key, t)))];
        }))
        .when(!projects.length, (el) => el.child(v_flex().p(8).gap(8).child(hint("A project is one or more folders you work on together. Add one to start.")).child(h_flex().child(button("first-project", "Add project", () => this.command("new-project"), { primary: true })))))
        .when(projects.length > 0 && !show.length, (el) => el.child(div().p(8).child(hint(query ? "Nothing matches." : this.filter === "you" ? "Nothing needs you." : this.filter === "archived" ? "No archived tasks." : "No tasks yet.")))
        .when(projects.length > 0 && !query, (el) => el.child(h_flex().px(6).pt(8).child(button("more-project", "Add project", () => this.command("new-project"), { small: true })))))));
  }

  projectRow(p, count, folded, t) {
    return h_flex().id(`p-${p.key}`).h(28).px(6).gap(6).flex_none().items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.folded[p.key] = !this.folded[p.key]; cx.notify(); })
      .child(div().w(10).text_size(10).text_color(t.dim).child(folded ? "▸" : "▾"))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).font_medium().child(p.doc.name))
      .when(Boolean(p.machine), (el) => el.child(badge(p.machine.slice(0, 14), isOffline(p.machine) ? t.blocked : t.muted)))
      .when(folded && count > 0, (el) => el.child(div().text_size(11).text_color(t.dim).child(String(count))))
      .child(button(`pe-${p.key}`, p.error ? "Damaged" : "Edit", () => { if (!p.error) dialog("project", { project: p.key }, 640, 660); }, { small: true, enabled: !p.error && !isOffline(p.machine) }))
      .child(button(`pn-${p.key}`, "+", () => dialog("new-task", { project: p.key }, 620, 640), { small: true, enabled: !p.error && !isOffline(p.machine) }));
  }

  taskRow({ item, state }, on, t) {
    return h_flex().id(`t-${item.key}`).h(30).pl(16).pr(8).gap(6).flex_none().items_center().rounded(6).cursor_pointer()
      .when(on, (el) => el.bg(t.selected)).when(!on, (el) => el.hover((s) => s.bg(t.hover))).when(isOffline(item.machine), (el) => el.opacity(0.55))
      .on_click(() => { select(item.key); run("layout.hide", { id: "sdlc-detail" }); })
      .child(glyph(state)).child(div().flex_1().min_w(0).truncate().child(item.doc.title))
      .child(div().flex_none().text_size(10.5).text_color(t.dim).child(item.error ? "damaged file" : ["running", "ready"].includes(state) ? "" : STATES[state][0]));
  }
}
