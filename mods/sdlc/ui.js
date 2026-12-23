// Small shared pieces of UI, and what every part has in common.
import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, TextareaState, Textarea } from "gpui-base";
import { theme, openOverlay, closeOverlay, knownAgents, shared } from "herdr";
import { message } from "./store.js";

export const STATES = {
  locked: ["Waiting", "dim", "·"], ready: ["Ready", "muted", "○"], running: ["Running", "working", "●"], needs_you: ["Needs you", "blocked", "!"],
  failed: ["Did not start", "blocked", "×"], no_output: ["No output", "blocked", "?"], review: ["Review output", "done", "◐"],
  approved: ["Approved", "ansi2", "✓"], done: ["Done", "ansi2", "✓"], skipped: ["Skipped", "dim", "–"], archived: ["Archived", "dim", "–"],
};
// Some agents never tell Herdr when they are waiting for an answer, so the word mustn't claim more than is known.
export const stateText = (v) => (v.silent ? "Running or waiting" : STATES[v.state][0]);
export const stateColor = (state) => theme()[STATES[state][1]] ?? theme().muted;
export const glyph = (state, size = 12) => {
  const g = div().w(size + 4).flex_none().text_center().text_size(size).text_color(stateColor(state)).child(STATES[state][2]);
  return state === "running" ? g.loop("opacity", { from: 0.35, to: 1, period: 1400 }) : g;
};

const agentCache = (globalThis[Symbol.for("sdlc.agents.v1")] ??= new Map());
/** Agents on a machine, from the last check; `refreshAgents` asks again. */
export const agentsOn = (on) => agentCache.get(on ?? "") ?? shared("new-menu.agents")?.[on ?? ""] ?? [];
export async function refreshAgents(on) { const list = await knownAgents({ on }); agentCache.set(on ?? "", list); return list; }
export const agentIcon = (key, on, size = 14) => {
  const a = agentsOn(on).find((x) => x.key === key);
  return a?.icon ? (a.tint ? svg(a.icon).size(size).flex_none().text_color(theme().foreground) : image(a.icon).size(size).flex_none()) : div().w(0);
};
export const agentName = (key, on) => agentsOn(on).find((x) => x.key === key)?.name ?? key ?? "agent";

export const dialog = (part, extra = {}, width = 560, height = 520) => openOverlay({ mod: "sdlc", kind: "dialog", modal: true, width, height, props: { part, ...extra } });

export function button(id, text, onClick, { primary = false, enabled = true, small = false, danger = false } = {}) {
  const t = theme();
  return h_flex().id(id).h(small ? 24 : 30).px(small ? 9 : 13).flex_none().items_center().justify_center().rounded(small ? 6 : 8).border_1()
    .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : danger ? t.blocked : t.foreground)
    .text_size(small ? 11.5 : 12.5).whitespace_nowrap().on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .when(!enabled, (el) => el.opacity(0.45)).when(enabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.85)).on_click((e, cx) => { cx.stop_propagation(); onClick(e, cx); })).child(text);
}
export function chip(id, text, on, onClick, icon) {
  const t = theme();
  return h_flex().id(id).h(25).px(9).gap(6).flex_none().items_center().rounded(7).border_1().border_color(on ? t.accent : t.border).bg(on ? t.selected : t.raised)
    .text_size(12).text_color(on ? t.foreground : t.muted).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(onClick).when(Boolean(icon), (el) => el.child(icon)).child(text);
}
export const badge = (text, color) => div().px(5).py(1).flex_none().rounded(4).border_1().border_color(theme().border).text_size(10).text_color(color ?? theme().muted).whitespace_nowrap().child(text);
export const label = (text, hint) => h_flex().gap(8).items_center().pt(4).child(div().text_size(11.5).font_medium().text_color(theme().muted).child(text)).when(Boolean(hint), (el) => el.child(div().flex_1().min_w(0).truncate().text_size(11).text_color(theme().dim).child(hint)));
export const hint = (text) => div().text_size(11.5).text_color(theme().dim).child(text);
export const wrap = () => h_flex().flex_wrap().gap(6);
export const toggle = (id, text, about, on, onClick) => {
  const t = theme();
  return h_flex().id(id).gap(10).py(4).items_center().cursor_pointer().on_click(onClick)
    .child(h_flex().w(30).h(17).flex_none().p(2).rounded(9).bg(on ? t.accent : t.input).when(on, (el) => el.justify_end()).child(div().size(13).rounded(7).bg(t.background)))
    .child(v_flex().flex_1().min_w(0).child(div().text_size(12.5).text_color(t.foreground).child(text)).child(hint(about)));
};

/** What every part shares: fields, one running action at a time, and dialogs. */
export class Part {
  init() {}
  /** Runs something slow and shows its progress or failure. */
  act(cx, busy, work) {
    if (this.busy) return;
    this.busy = busy; this.error = null; cx.notify();
    cx.spawn(async (cx) => {
      try { await work(cx); } catch (e) { this.error = message(e); }
      this.busy = null; cx.notify();
    });
  }
  input(name, value = "", { placeholder = "", rows = 0, submit } = {}) {
    this.fields ??= {};
    const state = rows ? TextareaState.new({ value, placeholder, rows }) : InputState.new({ value, placeholder });
    const field = (this.fields[name] = { state, rows, focused: false });
    state.on("change", (_e, cx) => { this.changed?.(name); cx.notify(); });
    state.on("focus", (_e, cx) => { field.focused = true; cx.notify(); });
    state.on("blur", (_e, cx) => { field.focused = false; cx.notify(); });
    if (submit) state.on("submit", (_e, cx) => submit(cx));
    return field;
  }
  value(name) { return this.fields[name].state.value().trim(); }
  field(name) {
    const t = theme(), f = this.fields[name];
    const el = f.rows ? Textarea.new(f.state).min_h(f.rows * 18 + 14).py(7) : Input.new(f.state).h(31).items_center();
    return el.w_full().px(9).rounded(8).border_1().border_color(f.focused ? t.accent : t.input).bg(t.background).text_size(12.5).text_color(t.foreground);
  }
  drop(name) { this.fields?.[name]?.state.release(); if (this.fields) delete this.fields[name]; }
  close() { closeOverlay(this.overlay); }

  /** The frame of a dialog: title, scrolling body, then problems and buttons. */
  frame(title, body, buttons, { cancel = "Cancel" } = {}) {
    const t = theme();
    return v_flex().size_full().min_h(0).bg(t.popover).text_color(t.foreground).text_size(12.5)
      .child(h_flex().flex_none().px(18).pt(16).pb(10).child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().child(title)).child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(div().flex_1().min_h(0).child(v_flex().id("dialog-body").size_full().px(18).pb(12).gap(8).overflow_y_scrollbar().children(body.filter(Boolean))))
      .child(v_flex().flex_none().px(18).py(12).gap(8).border_t(1).border_color(t.border)
        .when(Boolean(this.error), (el) => el.child(div().max_h(90).id("dialog-error").overflow_y_scroll().text_size(12).text_color(t.blocked).child(this.error)))
        .child(h_flex().gap(8).items_center().child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(this.busy ?? "")).child(button("cancel", cancel, () => this.close())).children(buttons.filter(Boolean))));
  }
}
