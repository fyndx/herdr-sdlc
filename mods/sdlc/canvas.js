// The canvas: a task's phases as nodes, what each produced, and loops where work was sent back.
import { div, PathBuilder } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, shared, run, settings, checking } from "herdr";
import { Part, STATES, agentIcon, agentName, badge, button, dialog, glyph, hint, stateColor, stateText } from "./ui.js";
import { allProjects, contextOf, isOffline, projectBy, select, selected, taskBy } from "./store.js";
import { checksOf, phaseView } from "./lib/model.js";
import { clampPan, fit, layoutGraph, zoomAt } from "./lib/graph.js";
import { changesOf, openSession, sharing, writesCode } from "./launch.js";

const current = () => { shared("sdlc.tick"); return taskBy(selected().task); };

export class Head extends Part {
  render() {
    const t = theme(), item = current(), project = item && projectBy(item.projectKey), live = item && !item.error && !isOffline(item.machine);
    return h_flex().size_full().px(14).gap(8).items_center().bg(t.chrome).text_color(t.foreground).text_size(12.5)
      .when(!item, (el) => el.child(div().text_color(t.dim).child("SDLC")))
      .when(Boolean(item), (el) => el.child(div().flex_none().text_color(t.dim).child(project?.doc.name ?? item.project)).child(div().text_color(t.dim).child("/"))
        .child(div().min_w(0).truncate().font_semibold().child(item.doc.title))
        .when(Boolean(item.machine), (el) => el.child(badge(item.machine)))
        .when(item.doc.worktrees.length > 0, (el) => el.child(badge(item.doc.worktrees[0].branch))))
      .child(div().flex_1())
      .when(Boolean(live), (el) => el.child(button("edit-phases", "Edit phases", () => dialog("new-task", { task: item.key }, 620, 560), { small: true }))
        .child(button("archive", item.doc.archived ? "Unarchive" : "Archive", () => dialog("archive", { task: item.key }, 480, 260), { small: true })));
  }
}

export class Canvas extends Part {
  init() { this.view = null; this.size = null; this.changes = {}; }

  /** Git summaries, refreshed when a phase's run or state changes, not on every redraw. */
  measure(item, views, cx) {
    if (checking() || isOffline(item.machine)) return;
    for (const { phase, v } of views) {
      if (!v.run || !writesCode(phase) || v.run.changes || !Object.keys(v.run.baseShas ?? {}).length) continue;
      const key = `${item.key}/${phase.id}/${v.run.n}`, had = this.changes[key], stamp = v.state === "running" ? Math.floor(Date.now() / 15000) : `${v.state}:${item.sums[v.run.output]}`;
      if (had?.stamp === stamp) continue;
      this.changes[key] = { ...had, stamp };
      cx.spawn(async (cx) => { try { this.changes[key].list = await changesOf(item, v.run); cx.notify(); } catch { /* shown as unknown */ } });
    }
  }

  render(cx) {
    const t = theme(), item = current();
    const root = v_flex().id("sdlc-canvas").size_full().relative().overflow_hidden().bg(t.canvas).text_color(t.foreground)
      .on_size_change((size, cx) => { const z = settings().zoom ?? 1; this.size = { width: size.width / z, height: size.height / z }; if (!this.touched) this.view = null; cx.notify(); });
    if (!item) return root.items_center().justify_center().gap(10).child(hint(allProjects().length ? "Choose a task on the left, or make one." : "Add a project, then a task, to see its phases here."))
      .child(button("canvas-new", allProjects().length ? "New task" : "Add project", () => (allProjects().length ? dialog("new-task", {}, 620, 640) : dialog("project", {}, 640, 660)), { primary: true }));
    if (item.error) return root.items_center().justify_center().gap(6).child(div().text_color(t.blocked).child(`This task's file is damaged: ${item.error}.`)).child(hint(`${item.dir}/task.json`));

    if (this.shown !== item.key) { this.shown = item.key; this.view = null; this.touched = false; this.error = null; }
    const graph = layoutGraph(item.doc.phases), context = contextOf(item);
    this.view ??= fit(graph, this.size);
    const { x, y, zoom } = this.view, views = item.doc.phases.map((phase) => ({ phase, v: phaseView(item.doc, phase, context) }));
    this.measure(item, views, cx);
    const point = (e) => { const z = settings().zoom ?? 1, p = e.local_position ?? e.position; return { x: p.x / z, y: p.y / z }; };
    const move = (next, cx) => { this.touched = true; this.view = this.size ? clampPan(next, graph, this.size) : next; cx.notify(); };
    const busy = sharing(item, (other) => other.doc.phases.some((p) => writesCode(p) && phaseView(other.doc, p, contextOf(other)).state === "running"));

    return root
      .on_scroll_wheel((e, cx) => {
        cx.stop_propagation();
        const z = settings().zoom ?? 1;
        if (e.modifiers.platform || e.modifiers.control) move(zoomAt(this.view, point(e), 1 + e.delta.y / 300), cx);
        else move({ ...this.view, x: this.view.x + e.delta.x / z, y: this.view.y + e.delta.y / z }, cx);
      })
      .on_pinch((e, cx) => move(zoomAt(this.view, point(e), 1 + e.delta), cx))
      .on_mouse_down("left", (e) => { this.drag = { at: e.position, x: this.view.x, y: this.view.y }; })
      .on_window_mouse_move((e, cx) => {
        if (!this.drag) return;
        if (e.pressed_button !== "left") { this.drag = null; return; }
        const z = settings().zoom ?? 1;
        move({ ...this.view, x: this.drag.x + (e.position.x - this.drag.at.x) / z, y: this.drag.y + (e.position.y - this.drag.at.y) / z }, cx);
      })
      .on_window_mouse_up("left", () => { this.drag = null; })
      .children(graph.edges.map((e) => this.edge(e, x, y, zoom, t)))
      .children(graph.edges.filter((e) => e.kind === "back").map((e) => div().absolute().left(x + ((e.x1 + e.x2) / 2 - 40) * zoom).top(y + (e.y1 + e.drop * 0.75 + 5) * zoom).w(80 * zoom).text_center().text_size(10.5 * zoom).text_color(t.blocked).child(`sent back${e.count > 1 ? ` ×${e.count}` : ""}`)))
      .children(views.map(({ phase, v }, i) => this.node(item, phase, v, graph.nodes[i], zoom, x, y, t)))
      .child(h_flex().absolute().left(12).bottom(10).gap(6)
        .child(button("fit", "Fit", (_e, cx) => { this.touched = false; this.view = null; cx.notify(); }, { small: true })))
      .when(Boolean(this.error || this.busy || busy.length), (el) => el.child(div().absolute().left(60).right(12).bottom(14).truncate().text_size(11.5).text_color(this.busy ? t.muted : t.blocked)
        .child(this.busy ?? this.error ?? `“${busy[0].doc.title}” is changing the same folder, so changes may be mixed.`)));
  }

  edge(e, x, y, z, t) {
    const X = (v) => x + v * z, Y = (v) => y + v * z;
    const line = e.kind === "next"
      ? PathBuilder.stroke(1.5).move_to(X(e.x1), Y(e.y1)).line_to(X(e.x2) - 7 * z, Y(e.y2))
      : PathBuilder.stroke(1.5).dash_array([5, 4]).move_to(X(e.x1), Y(e.y1)).cubic_bezier_to(X(e.x2), Y(e.y2) + 7 * z, X(e.x1), Y(e.y1 + e.drop), X(e.x2), Y(e.y2 + e.drop));
    const [hx, hy] = [X(e.x2), Y(e.y2)], s = 7 * z;
    const head = PathBuilder.fill().move_to(hx, hy);
    if (e.kind === "next") head.line_to(hx - s, hy - s * 0.6).line_to(hx - s, hy + s * 0.6).close();
    else head.line_to(hx - s * 0.6, hy + s).line_to(hx + s * 0.6, hy + s).close();
    const color = e.kind === "next" ? t.dim : t.blocked, paint = (p) => globalThis.window.paint_path(p.build(), color).absolute().top(0).left(0).size_full();
    return div().absolute().inset_0().child(paint(line)).child(paint(head));
  }

  node(item, phase, v, at, z, x, y, t) {
    const chosen = selected().phase === phase.id, r = v.run, key = `${item.key}/${phase.id}/${r?.n}`;
    const changes = r?.changes ?? this.changes[key]?.list, files = changes?.reduce((n, c) => n + c.files.length, 0);
    const checks = checksOf(r), failed = checks.filter((c) => c.state === "failed").length, running = checks.some((c) => c.state === "running");
    const line = (...parts) => h_flex().h(17 * z).gap(5 * z).items_center().text_size(11.5 * z).text_color(t.muted).children(parts.filter(Boolean));
    const action = this.action(item, phase, v);
    return v_flex().id(`node-${phase.id}`).absolute().left(x + at.x * z).top(y + at.y * z).w(at.w * z).h(at.h * z).p(10 * z).gap(3 * z)
      .rounded(10 * z).bg(t.surface).border_1().border_color(chosen ? t.accent : v.state === "needs_you" ? t.blocked : t.border)
      .when(["locked", "skipped"].includes(v.state), (el) => el.opacity(0.6)).cursor_pointer().hover((s) => s.border_color(t.accent))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(() => { select(item.key, phase.id); run("layout.show", { id: "sdlc-detail" }); })
      .child(h_flex().h(19 * z).gap(5 * z).items_center().child(glyph(v.state, 12 * z)).child(div().flex_1().min_w(0).truncate().text_size(13 * z).font_semibold().child(phase.title))
        .when(v.outdated, (el) => el.child(div().text_size(10 * z).text_color(t.blocked).child("outdated")))
        .when((r?.n ?? 0) > 1, (el) => el.child(div().text_size(10 * z).text_color(t.dim).child(`run ${r.n}`))))
      .child(r ? line(agentIcon(r.agent, item.machine, 13 * z), div().min_w(0).truncate().child([agentName(r.agent, item.machine), r.persona].filter(Boolean).join(" · "))) : line(div().child("No agent yet")))
      .child(line(v.hasOutput && div().min_w(0).truncate().child(r.output), files !== undefined && files > 0 && div().flex_none().child(`${files} file${files === 1 ? "" : "s"}`),
        running ? div().flex_none().text_color(t.working).child("checking") : failed ? div().flex_none().text_color(t.blocked).child(`${failed} failed`) : checks.length > 0 && checks.every((c) => c.state === "passed") && div().flex_none().text_color(t.ansi2).child("checks pass")))
      .child(div().flex_1())
      .child(h_flex().items_center().child(div().flex_1().min_w(0).truncate().text_size(11 * z).text_color(stateColor(v.state)).child(stateText(v)))
        .when(Boolean(action) && z > 0.7, (el) => el.child(button(`act-${phase.id}`, action[0], action[1], { small: true, primary: action[2] }))));
  }

  /** The one thing to do next, if there is one. */
  action(item, phase, v) {
    if (v.offline || item.doc.archived) return null;
    const show = () => { select(item.key, phase.id); run("layout.show", { id: "sdlc-detail" }); };
    if (v.state === "ready") return ["Start", () => dialog("start", { task: item.key, phase: phase.id }, 560, 560), true];
    if (v.state === "failed") return ["Try again", () => dialog("start", { task: item.key, phase: phase.id }, 560, 560), true];
    if (v.state === "review" && v.outdated) return ["Run again", () => dialog("start", { task: item.key, phase: phase.id }, 560, 560), true];
    if (v.state === "review") return ["Review", show, true];
    if (v.state === "no_output") return ["Resolve", show, true];
    if (["running", "needs_you"].includes(v.state)) return ["Open", (_e, cx) => this.act(cx, "Opening…", () => openSession(item, phase, v.run)), v.state === "needs_you"];
    return null;
  }
}
