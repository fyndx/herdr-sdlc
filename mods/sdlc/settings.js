// Where tasks are kept on each machine, and the default persona for each phase.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, shared, setShared, pickFolder, checking } from "herdr";
import { Part, badge, button, chip, dialog, hint, label, wrap } from "./ui.js";
import { FALLBACK, isOffline, machineNames, machineState, personas, rootSetting, setRoot, vaults } from "./store.js";
import { choosePersona } from "./lib/persona.js";
import { personaRows } from "./project.js";

export class Settings extends Part {
  init(cx) {
    this.vaults = [];
    machineNames().forEach((on, i) => this.input(`root${i}`, rootSetting(on) ?? "", { placeholder: FALLBACK }));
    if (!checking()) cx.spawn(async (cx) => { this.vaults = await vaults(); cx.notify(); });
  }
  apply(on, i, path, cx) {
    this.act(cx, "Reading that folder…", async () => {
      if (path && !/^[/~]/.test(path)) throw new Error("Use a full path, or one that starts with ~.");
      this.fields[`root${i}`].state.set_value(path);
      await setRoot(on, path || null);
      const problem = machineState(on)?.error;
      if (problem) throw new Error(problem);
    });
  }
  render() {
    const t = theme(), chosen = shared("sdlc.personas") ?? {};
    return this.frame("SDLC settings", [
      label("Storage", "tasks stay on the machine their agents run on"),
      ...machineNames().filter((on, i) => this.fields[`root${i}`]).map((on, i) => {
        const value = this.value(`root${i}`), dirty = value !== (rootSetting(on) ?? "");
        return v_flex().p(9).gap(6).rounded(8).bg(t.raised)
          .child(h_flex().gap(8).items_center().child(div().font_medium().child(on ?? "This Mac")).when(isOffline(on), (el) => el.child(badge("offline", t.blocked))).child(div().flex_1())
            .child(hint(`${machineState(on)?.projects?.length ?? 0} projects, ${machineState(on)?.tasks?.length ?? 0} tasks`)))
          .child(h_flex().gap(6).items_center().child(div().flex_1().min_w(0).child(this.field(`root${i}`)))
            .when(!on, (el) => el.child(button("pick", "Choose…", (_e, cx) => cx.spawn(async (cx) => { const path = await pickFolder({ prompt: "Use this folder" }); if (path) this.apply(on, i, path, cx); }), { small: true })))
            .child(button(`apply${i}`, "Apply", (_e, cx) => this.apply(on, i, value, cx), { small: true, primary: dirty, enabled: dirty && !this.busy })))
          .when(!on && this.vaults.length > 0, (el) => el.child(wrap().items_center().child(hint("Obsidian vaults:")).children(this.vaults.map((path) => chip(`v-${path}`, path.split("/").pop(), value === `${path}/SDLC`, (_e, cx) => this.apply(on, i, `${path}/SDLC`, cx))))));
      }),
      hint(`Empty means ${FALLBACK} in that machine's home. Changing it does not move existing tasks. If a folder syncs, plans and reviews sync with it, including any code they quote.`),
      label("Default personas", "a project can override these"),
      ...personaRows(chosen, (kind) => `Automatic (${choosePersona(kind, personas(), {})?.name ?? "none"})`, (kind, id) => { const next = { ...shared("sdlc.personas") }; if (id) next[kind] = id; else delete next[kind]; setShared("sdlc.personas", next); }),
      h_flex().pt(6).child(button("personas", "Edit personas", () => { this.close(); dialog("personas", {}, 760, 600); })),
    ], [], { cancel: "Close" });
  }
}
