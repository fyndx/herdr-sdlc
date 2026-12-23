// Project settings: folders and their commands, defaults for new tasks, and who does each phase.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, props, spaces, panes, pickFolder, shared, exec } from "herdr";
import { Part, badge, button, chip, hint, label, toggle, wrap } from "./ui.js";
import { homeOf, isOffline, machineNames, personas, projectBy, saveProject } from "./store.js";
import { KINDS, PRESETS } from "./lib/presets.js";
import { choosePersona } from "./lib/persona.js";

const COMMANDS = [["test", "Test", "bun test"], ["lint", "Lint", "bun run lint"], ["build", "Build", "bun run build"], ["setup", "Setup for a new worktree", "bun install"]];

/** Steps through personas for each kind of phase; `inherit` names what unset means. */
export function personaRows(chosen, inherit, onChange) {
  const t = theme(), list = [null, ...personas()];
  return Object.entries(KINDS).map(([kind, k]) => {
    const at = Math.max(0, list.findIndex((p) => p && p.id === chosen[kind])), step = (by) => (_e, cx) => { onChange(kind, list[(at + by + list.length) % list.length]?.id ?? null); cx.notify(); };
    return h_flex().h(28).gap(8).items_center().child(div().w(90).text_color(t.muted).child(k.title)).child(button(`prev-${kind}`, "‹", step(-1), { small: true }))
      .child(div().w(210).text_center().truncate().text_color(at ? t.foreground : t.dim).child(at ? list[at].name : inherit(kind))).child(button(`next-${kind}`, "›", step(1), { small: true }));
  });
}

export class Project extends Part {
  init() {
    const p = (this.existing = projectBy(props()?.project)), doc = p?.doc;
    this.on = p?.machine ?? null; this.rows = []; this.count = 0;
    this.preset = doc?.preset ?? "feature"; this.worktree = doc?.worktree ?? false; this.autoChecks = doc?.autoChecks ?? false; this.personas = { ...doc?.personas };
    this.input("name", doc?.name ?? "", { placeholder: "Name" }).state.focus();
    this.input("context", (doc?.context ?? []).join("\n"), { placeholder: "CLAUDE.md", rows: 2 });
    this.input("notes", p?.notes ?? "", { placeholder: "Conventions, gotchas, how to run it…", rows: 4 });
    for (const f of doc?.folders ?? []) this.addFolder(f);
  }
  addFolder(f = {}) {
    const id = `f${this.count++}`;
    this.rows.push({ id, open: false });
    this.input(`${id}.path`, f.path ?? "", { placeholder: "/path/to/folder" }); this.input(`${id}.label`, f.label ?? "", { placeholder: "Label" });
    for (const [key, , example] of COMMANDS) this.input(`${id}.${key}`, f[key] ?? "", { placeholder: example });
    if (f.path && !this.value("name")) this.fields.name.state.set_value(f.path.split("/").filter(Boolean).pop() ?? "");
  }
  paths() { return this.rows.map((r) => this.value(`${r.id}.path`)).filter(Boolean); }
  suggestions() {
    const used = new Set(this.paths()), found = new Set();
    for (const s of spaces().filter((x) => (x.machine ?? null) === this.on)) {
      const tabs = new Set(s.tabs.map((x) => x.id));
      for (const path of [s.folder, ...panes().filter((p) => tabs.has(p.tab)).map((p) => p.cwd)]) if (path && !used.has(path) && path.split("/").length > 3) found.add(path);
    }
    return [...found].slice(0, 6);
  }
  save(cx) {
    this.act(cx, "Saving…", async () => {
      const folders = [], home = await homeOf(this.on);
      for (const r of this.rows) {
        let path = this.value(`${r.id}.path`).replace(/(.)\/+$/, "$1");
        if (!path) continue;
        if (path.startsWith("~")) path = home + path.slice(1);
        if (!path.startsWith("/")) throw new Error(`${path} should be a full path.`);
        if (folders.some((f) => f.path === path)) throw new Error(`${path} is listed twice.`);
        if ((await exec("test", ["-d", path], { on: this.on })).code !== 0) throw new Error(`There is no folder ${path}${this.on ? ` on ${this.on}` : ""}.`);
        folders.push({ label: this.value(`${r.id}.label`), path, ...Object.fromEntries(COMMANDS.map(([k]) => [k, this.value(`${r.id}.${k}`)]).filter(([, v]) => v)) });
      }
      if (!folders.length) throw new Error("Add at least one folder.");
      await saveProject(this.on, this.existing, {
        name: this.value("name"), preset: this.preset, worktree: this.worktree, autoChecks: this.autoChecks, folders, personas: Object.fromEntries(Object.entries(this.personas).filter(([, v]) => v)),
        context: this.value("context").split("\n").map((s) => s.trim()).filter(Boolean),
      }, this.value("notes"));
      this.close();
    });
  }
  folder(r, t) {
    return v_flex().p(9).gap(6).rounded(8).bg(t.raised)
      .child(h_flex().gap(6).items_center().child(div().w(110).flex_none().child(this.field(`${r.id}.label`))).child(div().flex_1().min_w(0).child(this.field(`${r.id}.path`)))
        .child(button(`cmd-${r.id}`, r.open ? "Less" : "Commands", (_e, cx) => { r.open = !r.open; cx.notify(); }, { small: true }))
        .child(button(`rm-${r.id}`, "Remove", (_e, cx) => { this.rows = this.rows.filter((x) => x !== r); cx.notify(); }, { small: true })))
      .when(r.open, (el) => el.children(COMMANDS.map(([key, text]) => h_flex().gap(8).items_center().child(div().w(150).flex_none().text_size(11.5).text_color(t.muted).child(text)).child(div().flex_1().min_w(0).child(this.field(`${r.id}.${key}`))))));
  }
  render() {
    const t = theme(), again = (f) => (_e, cx) => { f(); cx.notify(); }, ideas = this.suggestions(), names = machineNames();
    return this.frame(this.existing ? "Project settings" : "New project", [
      label("Name"), this.field("name"),
      !this.existing && names.length > 1 && label("Machine", "its folders and agents are all there"),
      !this.existing && names.length > 1 && wrap().children(names.map((on) => chip(`m-${on ?? "local"}`, on ?? "This Mac", on === this.on, again(() => { if (!isOffline(on) && on !== this.on) { this.on = on; this.rows = []; } }), isOffline(on) && badge("offline", t.blocked)))),
      label("Folders", "one or more"), ...this.rows.map((r) => this.folder(r, t)),
      wrap().child(button("add", "Add folder", (_e, cx) => {
        if (this.on) { this.addFolder(); cx.notify(); return; }
        cx.spawn(async (cx) => { const path = await pickFolder({ prompt: "Add" }); if (path) this.addFolder({ path }); cx.notify(); });
      }, { small: true })).children(ideas.map((path) => chip(`idea-${path}`, `+ ${path.split("/").pop()}`, false, again(() => this.addFolder({ path }))))),
      ideas.length > 0 && hint("Suggestions come from your open spaces."),
      label("New tasks start as"), wrap().children(Object.entries(PRESETS).map(([id, x]) => chip(`p-${id}`, x.title, this.preset === id, again(() => { this.preset = id; })))),
      toggle("wt", "Give new tasks their own worktree", "You can still change it for each task.", this.worktree, again(() => { this.worktree = !this.worktree; })),
      toggle("ac", "Run checks when Code finishes", "Uses each folder's test and lint commands.", this.autoChecks, again(() => { this.autoChecks = !this.autoChecks; })),
      label("Files every agent should read", "one per line"), this.field("context"), label("Notes for every agent"), this.field("notes"),
      label("Personas", "who does each phase in this project"),
      ...personaRows(this.personas, (kind) => `Default (${choosePersona(kind, personas(), { global: shared("sdlc.personas") ?? {} })?.name ?? "none"})`, (kind, id) => { this.personas[kind] = id; }),
    ], [button("save", "Save", (_e, cx) => this.save(cx), { primary: true, enabled: Boolean(this.value("name")) && !this.busy })]);
  }
}
