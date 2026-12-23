// New task, and editing the phases of one: presets, by hand, or an agent's suggestion.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, props, exec, checking } from "herdr";
import { Part, agentIcon, agentsOn, badge, button, chip, hint, label, refreshAgents, toggle, wrap } from "./ui.js";
import { allProjects, createTask, isOffline, projectBy, select, selected, taskBy, updateTask } from "./store.js";
import { KINDS, PRESETS, phasesFrom } from "./lib/presets.js";
import { movePhase, newTask } from "./lib/model.js";
import { canSuggest, parseSuggestion, suggestArgv, suggestPrompt } from "./lib/adapters.js";
import { makeWorktrees, repoInfo, startFolderOf } from "./launch.js";

export class NewTask extends Part {
  init(cx) {
    this.item = taskBy(props()?.task);
    if (this.item) {
      this.project = projectBy(this.item.projectKey); this.kinds = this.item.doc.phases.map((p) => ({ ...p }));
      if (!checking()) cx.spawn(async (cx) => { await refreshAgents(this.item.machine).catch(() => {}); cx.notify(); });
      return;
    }
    this.input("title", "", { placeholder: "Add a rate limit to login" }).state.focus();
    this.input("about", "", { placeholder: "What should be true when this is done?", rows: 5 });
    this.choose(projectBy(props()?.project) ?? projectBy(taskBy(selected().task)?.projectKey) ?? allProjects().find((p) => !p.error && !isOffline(p.machine)), cx);
  }

  choose(project, cx) {
    this.project = project;
    if (!project) return;
    this.type = project.doc.preset; this.kinds = phasesFrom((PRESETS[this.type] ?? PRESETS.feature).phases);
    this.folders = new Set(project.doc.folders.map((f) => f.path)); this.start = project.doc.folders[0]?.path;
    this.worktree = project.doc.worktree; this.repos = {}; this.reason = null;
    if (checking()) return;
    cx.spawn(async (cx) => {
      refreshAgents(project.machine).then(() => cx.notify()).catch(() => {});
      for (const f of project.doc.folders) this.repos[f.path] = await repoInfo(f.path, project.machine);
      if (this.project === project) cx.notify();
    });
  }

  suggest(agent, cx) {
    const kinds = Object.keys(KINDS);
    this.act(cx, `${agent.name} is reading the task…`, async () => {
      const title = this.item?.doc.title ?? this.value("title"), about = this.item?.doc.description ?? this.value("about");
      const [cmd, ...args] = suggestArgv(agent.key, suggestPrompt(title, about, kinds), kinds);
      const r = await exec(cmd, args, { cwd: this.item ? startFolderOf(this.item) : this.start, on: this.project.machine, timeout: 180_000 });
      const found = r.code === 0 && parseSuggestion(r.stdout, kinds);
      if (!found) throw new Error(`${agent.name} gave no usable suggestion, so your phases are unchanged. ${(r.stderr || r.stdout).trim().slice(0, 240)}`);
      const kept = this.kinds.filter((p) => p.runs.length), fresh = phasesFrom([...kept.map((p) => p.kind), ...found.phases.filter((k) => !kept.some((p) => p.kind === k))]);
      this.kinds = [...kept, ...fresh.slice(kept.length)];
      this.reason = found.reason; this.type = null;
    });
  }

  add(kind) {
    const used = new Set(this.kinds.map((p) => p.id));
    let n = 1;
    while (used.has(n === 1 ? kind : `${kind}-${n}`)) n++;
    const [made] = phasesFrom([kind]);
    this.kinds = [...this.kinds, n === 1 ? made : { ...made, id: `${kind}-${n}`, title: `${made.title} ${n}` }];
  }

  save(cx) {
    this.act(cx, "Saving…", async (cx) => {
      if (this.item) { await updateTask(this.item, (doc) => { const live = new Map(doc.phases.map((p) => [p.id, p])); doc.phases = [...this.kinds.map((p) => live.get(p.id) ?? p), ...doc.phases.filter((p) => p.runs.length && !this.kinds.some((k) => k.id === p.id))]; }); return this.close(); }
      const doc = newTask({
        title: this.value("title"), description: this.value("about"), type: this.type ?? "custom", phases: this.kinds, startFolder: this.start, worktree: this.worktree,
        folders: this.project.doc.folders.filter((f) => this.folders.has(f.path)).map(({ label, path }) => ({ label, path })),
      });
      if (this.worktree) doc.worktrees = await makeWorktrees(doc, this.project, (text) => { this.busy = text; cx.notify(); });
      select(await createTask(this.project, doc));
      this.close();
    });
  }

  render() {
    const t = theme(), p = this.project, again = (f) => (_e, cx) => { f(); cx.notify(); };
    if (!p) return this.frame("New task", [hint("Add a project first: a task belongs to one.")], []);
    const agents = agentsOn(p.machine).filter((a) => a.installed && canSuggest(a.key)), title = this.item ? this.item.doc.title : this.value("title");
    const phases = [
      label("Phases", "in order; you approve each one before the next"),
      !this.item && wrap().children(Object.entries(PRESETS).map(([id, x]) => chip(`preset-${id}`, x.title, this.type === id, again(() => { this.type = id; this.reason = null; this.kinds = phasesFrom(x.phases); })))),
      v_flex().gap(4).children(this.kinds.map((k, i) => h_flex().id(`k-${k.id}`).h(30).px(9).gap(8).items_center().rounded(7).bg(t.raised)
        .child(div().w(14).text_color(t.dim).child(String(i + 1))).child(div().w(96).flex_none().font_medium().child(k.title)).child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(KINDS[k.kind]?.about ?? ""))
        .child(button(`up-${k.id}`, "↑", again(() => { this.kinds = movePhase(this.kinds, i, -1); }), { small: true, enabled: i > 0 })).child(button(`down-${k.id}`, "↓", again(() => { this.kinds = movePhase(this.kinds, i, 1); }), { small: true, enabled: i < this.kinds.length - 1 }))
        .child(button(`rm-${k.id}`, "Remove", again(() => { this.kinds = this.kinds.filter((x) => x !== k); }), { small: true, enabled: !k.runs.length })))),
      wrap().children(Object.entries(KINDS).map(([kind, x]) => chip(`add-${kind}`, `+ ${x.title}`, false, again(() => this.add(kind))))),
      agents.length > 0 && wrap().items_center().children(agents.map((a) => button(`ai-${a.key}`, `Suggest with ${a.name}`, (_e, cx) => this.suggest(a, cx), { small: true, enabled: Boolean(title) && !this.busy }))),
      this.reason && hint(this.reason),
    ];
    if (this.item) return this.frame("Edit phases", phases, [button("save", "Save", (_e, cx) => this.save(cx), { primary: true, enabled: this.kinds.length > 0 && !this.busy })]);

    const chosen = p.doc.folders.filter((f) => this.folders.has(f.path)), git = chosen.length > 0 && chosen.every((f) => this.repos[f.path]), dirty = chosen.some((f) => this.repos[f.path]?.dirty);
    if (this.worktree && Object.keys(this.repos).length === p.doc.folders.length && !git) this.worktree = false;
    return this.frame("New task", [
      label("Title"), this.field("title"), label("Description", "Markdown is fine; every agent reads this"), this.field("about"),
      label("Project"), wrap().children(allProjects().filter((x) => !x.error && !isOffline(x.machine)).map((x) => chip(`proj-${x.key}`, x.doc.name, x.key === p.key, (_e, cx) => { this.choose(x, cx); cx.notify(); }, x.machine && badge(x.machine.slice(0, 14))))),
      p.doc.folders.length > 1 && label("Folders", "click to include; agents start in the marked one"),
      p.doc.folders.length > 1 && v_flex().gap(4).children(p.doc.folders.map((f) => h_flex().gap(6).items_center().child(chip(`folder-${f.path}`, f.label || f.path.split("/").pop(), this.folders.has(f.path), again(() => {
        if (this.folders.has(f.path) && this.folders.size > 1) this.folders.delete(f.path); else this.folders.add(f.path);
        if (!this.folders.has(this.start)) this.start = [...this.folders][0];
      }))).child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(f.path)).when(this.folders.has(f.path), (el) => el.child(this.start === f.path ? badge("starts here", t.accent) : button(`start-${f.path}`, "Start here", again(() => { this.start = f.path; }), { small: true }))))),
      ...phases,
      git && toggle("worktree", "Give this task its own worktree", dirty ? "Uncommitted changes in the checkout will not be in it." : "A separate checkout and branch, so tasks don't touch each other's files.", this.worktree, again(() => { this.worktree = !this.worktree; })),
    ], [button("create", "Create task", (_e, cx) => this.save(cx), { primary: true, enabled: Boolean(title) && this.kinds.length > 0 && !this.busy })]);
  }
}
