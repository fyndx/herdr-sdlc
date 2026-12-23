// The persona editor. Each one is a Markdown file, so any other editor works too.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { Part, agentIcon, agentsOn, button, chip, hint, label, wrap } from "./ui.js";
import { personas, savePersona } from "./store.js";
import { KINDS } from "./lib/presets.js";

const EMPTY = { id: null, name: "", phases: [], agent: null, model: null, access: "write", body: "" };

export class Personas extends Part {
  init() {
    this.input("name", "", { placeholder: "Security reviewer" }); this.input("model", "", { placeholder: "The agent's default" });
    this.input("body", "", { placeholder: "How this persona works, what it checks, what it must not do.", rows: 11 });
    this.edit(personas()[0] ?? EMPTY);
  }
  edit(p) {
    this.persona = { ...p, phases: [...p.phases] }; this.error = null; this.saved = false;
    for (const key of ["name", "model", "body"]) this.fields[key].state.set_value(p[key] ?? "");
  }
  changed() { this.saved = false; }
  save(cx) {
    this.act(cx, "Saving…", async () => {
      this.persona.id = await savePersona({ ...this.persona, name: this.value("name"), model: this.value("model") || null, body: this.value("body") });
      this.saved = true;
    });
  }
  render() {
    const t = theme(), p = this.persona, set = (f) => (_e, cx) => { f(); this.saved = false; cx.notify(); }, agents = agentsOn(null);
    const shown = agents.filter((a) => a.installed || a.key === p.agent || ["claude", "codex", "cursor", "gemini", "opencode"].includes(a.key));
    return this.frame("Personas", [h_flex().gap(16).items_start()
      .child(v_flex().w(170).flex_none().gap(3).children(personas().map((x) => div().id(`e-${x.id}`).px(9).py(6).rounded(7).cursor_pointer().truncate().bg(x.id === p.id ? t.selected : t.popover).hover((s) => s.bg(t.hover)).on_click((_e, cx) => { this.edit(x); cx.notify(); }).child(x.name)))
        .child(h_flex().pt(6).child(button("new", "New persona", (_e, cx) => { this.edit(EMPTY); this.fields.name.state.focus(); cx.notify(); }, { small: true }))))
      .child(v_flex().flex_1().min_w(0).gap(7)
        .child(label("Name")).child(this.field("name"))
        .child(label("Good for")).child(wrap().children(Object.entries(KINDS).map(([k, x]) => chip(`k-${k}`, x.title, p.phases.includes(k), set(() => { p.phases = p.phases.includes(k) ? p.phases.filter((y) => y !== k) : [...p.phases, k]; })))))
        .child(label("Preferred agent")).child(wrap().child(chip("a-any", "Any", !p.agent, set(() => { p.agent = null; }))).children(shown.map((a) => chip(`a-${a.key}`, a.name, p.agent === a.key, set(() => { p.agent = a.key; }), agentIcon(a.key, null, 13)))))
        .child(label("Model", "used by Claude Code and Codex")).child(this.field("model"))
        .child(label("Access")).child(wrap().child(chip("rw", "Can edit code", p.access !== "read-only", set(() => { p.access = "write"; }))).child(chip("ro", "Read only", p.access === "read-only", set(() => { p.access = "read-only"; }))))
        .child(label("Instructions")).child(this.field("body")).child(hint("Changes apply to new runs. Past runs keep the text they were given.")))],
    [button("save", this.saved ? "Saved" : "Save", (_e, cx) => this.save(cx), { primary: true, enabled: Boolean(this.value("name")) && !this.busy })], { cancel: "Close" });
  }
}
