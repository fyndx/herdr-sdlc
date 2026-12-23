// The SDLC mod. A layout places its parts by `props.part`; dialogs open the rest.
import { View } from "gpui-kit";
import { props } from "herdr";
import { Tasks } from "./tasks.js";
import { Head, Canvas } from "./canvas.js";
import { Detail } from "./detail.js";
import { NewTask } from "./new-task.js";
import { Start, SendBack, Attach, Approve, Archive } from "./phase-dialogs.js";
import { Project } from "./project.js";
import { Settings } from "./settings.js";
import { Personas } from "./personas.js";

const PARTS = {
  tasks: Tasks, head: Head, canvas: Canvas, detail: Detail, "new-task": NewTask, start: Start, "send-back": SendBack,
  attach: Attach, approve: Approve, archive: Archive, project: Project, settings: Settings, personas: Personas,
};
const DEFAULT = "tasks";

export default class Sdlc extends View {
  init(_props, cx) {
    this.part = new (PARTS[props()?.part] ?? PARTS[DEFAULT])();
    // props() is only readable while Herdr is calling the mod, not after an await.
    this.part.overlay = props()?.overlay;
    this.part.init(cx);
  }
  render(cx) { return this.part.render(cx); }
}
