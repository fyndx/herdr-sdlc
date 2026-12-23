// Projects, tasks and personas on disk, here and on other machines. One copy of the data is
// shared by every open part of the mod; `bump` redraws them.
import { exec, readTextFile, writeTextFile, setShared, shared, home, appHome, machines, terminals } from "herdr";
import { parseDoc, serialize, slug } from "./lib/model.js";
import { parsePersona, personaText } from "./lib/persona.js";
import { SCAN, parseScan } from "./lib/scan.js";
import { taskOverview } from "./lib/markdown.js";

export const FALLBACK = "~/.herdr-sdlc";
const keyOf = (on) => on ?? "";
// Kept outside the module so a reload, which loads the code afresh, doesn't empty every open part.
const data = (globalThis[Symbol.for("sdlc.data.v1")] ??= { machines: {}, personas: [], homes: {}, loading: new Set(), tick: 0 });

export const bump = () => { data.tick += 1; setShared("sdlc.tick", `${Date.now()}.${data.tick}`); };
export const sh = (script, args = [], options = {}) => exec("sh", ["-c", script, "sh", ...args], options);
export const message = (e) => String(e?.message ?? e).replace(/^Error: /, "");
export async function must(promise, what) {
  const r = await promise;
  if (r.code !== 0) throw new Error(`${what}: ${(r.stderr || r.stdout).trim().slice(0, 400) || `exit ${r.code}`}`);
  return r.stdout;
}

export async function homeOf(on) {
  if (!on) return home();
  return (data.homes[on] ??= (await must(sh('printf %s "$HOME"', [], { on }), `Could not reach ${on}`)).trim());
}
export const rootSetting = (on) => shared("sdlc.roots")?.[keyOf(on)] ?? null;
export async function rootOf(on) {
  const set = rootSetting(on) ?? FALLBACK;
  return set.startsWith("~") ? (await homeOf(on)) + set.slice(1) : set;
}
export async function setRoot(on, path) {
  const roots = { ...shared("sdlc.roots") };
  if (path) roots[keyOf(on)] = path.replace(/(.)\/+$/, "$1"); else delete roots[keyOf(on)];
  setShared("sdlc.roots", roots);
  delete data.machines[keyOf(on)];
  await load(on);
  if (!on) await loadPersonas();
}

export const machineNames = () => [null, ...machines().map((m) => m.name).filter(Boolean)];
export const isOffline = (on) => Boolean(on) && (machines().find((m) => m.name === on)?.layout === "unavailable" || Boolean(data.machines[on]?.offline));
export const machineState = (on) => data.machines[keyOf(on)] ?? null;

function readAll(on, root, { files, sums }) {
  const projects = [], tasks = [];
  for (const [path, text] of Object.entries(files)) {
    const parts = path.split("/"), project = parts[0];
    if (parts[1] === "project.json") {
      const { doc, error } = parseDoc(text, "project");
      projects.push({ machine: on, root, slug: project, key: `${keyOf(on)}|${project}`, path: `${root}/${path}`, notes: files[`${project}/project.md`] ?? "", doc: doc ?? { name: project, folders: [], personas: {}, context: [] }, error });
    } else if (parts[2] === "task.json") tasks.push(taskItem(on, root, project, parts[1], text, sums));
  }
  projects.sort((a, b) => a.doc.name.localeCompare(b.doc.name));
  tasks.sort((a, b) => (b.doc.createdAt ?? 0) - (a.doc.createdAt ?? 0));
  return { projects, tasks };
}

function taskItem(on, root, project, dir, text, sums) {
  const { doc, error } = parseDoc(text, "task"), prefix = `${project}/${dir}/`;
  return {
    machine: on, root, project, dir: `${root}/${project}/${dir}`, key: `${keyOf(on)}|${project}/${dir}`, projectKey: `${keyOf(on)}|${project}`, error,
    doc: doc ?? { id: dir, title: dir, phases: [], folders: [], archived: false },
    sums: Object.fromEntries(Object.entries(sums).filter(([p]) => p.startsWith(prefix)).map(([p, s]) => [p.slice(prefix.length), s])),
  };
}

const signature = (m) => JSON.stringify([m?.projects?.map((p) => [p.key, p.doc, p.error, p.notes]), m?.tasks?.map((t) => [t.key, t.doc, t.error, t.sums]), m?.offline, m?.error]);

/** Reads one machine's storage. With `task`, only that task: cheap enough to poll. */
export async function load(on, task = null) {
  const key = keyOf(on), lock = `${key}|${task?.key ?? ""}`;
  if (data.loading.has(lock)) return;
  data.loading.add(lock);
  const before = data.machines[key], was = signature(before);
  try {
    const root = await rootOf(on);
    const rel = task ? task.dir.slice(root.length + 1) : "";
    const found = parseScan(await must(sh(SCAN, [root, rel], { on }), "Could not read storage"));
    if (task && before) {
      const text = found.files[`${rel}/task.json`];
      if (text) {
        const [project, dir] = rel.split("/"), item = taskItem(on, root, project, dir, text, found.sums);
        data.machines[key] = { ...before, offline: false, error: null, tasks: before.tasks.map((t) => (t.key === item.key ? item : t)) };
      }
    } else data.machines[key] = { root, offline: false, error: null, ...readAll(on, root, found) };
    if (on && signature(data.machines[key]) !== was) setShared("sdlc.cache", { ...shared("sdlc.cache"), [on]: data.machines[key] });
  } catch (e) {
    const cached = before ?? (on ? shared("sdlc.cache")?.[on] : null) ?? { projects: [], tasks: [] };
    data.machines[key] = { ...cached, offline: Boolean(on), error: message(e) };
  } finally { data.loading.delete(lock); }
  if (signature(data.machines[key]) !== was) bump();
}
export const loadAll = () => Promise.all(machineNames().map((on) => load(on)));

export const allProjects = () => machineNames().flatMap((on) => data.machines[keyOf(on)]?.projects ?? []);
export const allTasks = () => machineNames().flatMap((on) => data.machines[keyOf(on)]?.tasks ?? []);
export const projectBy = (key) => allProjects().find((p) => p.key === key) ?? null;
export const taskBy = (key) => allTasks().find((t) => t.key === key) ?? null;
export const contextOf = (item) => ({ terminals: terminals(), sums: item.sums, offline: isOffline(item.machine) });

export const selected = () => shared("sdlc.selected") ?? {};
export const select = (task, phase = null) => setShared("sdlc.selected", { task, phase });

// Writing. Nothing overwrites a change made elsewhere: every update names the text it replaces.
const parent = (path) => path.slice(0, path.lastIndexOf("/"));
const WRITE = 'printf %s "$1" | exec hc file write --on "$2" "$3"';

async function replace(on, path, before, after) {
  if (!on) return writeTextFile(path, after, before);
  if (before === null) return must(exec("sh", ["-c", WRITE, "sh", after, on, path]), "Could not write");
  return must(exec("hc", ["file", "edit", "--on", on, `--old=${before}`, `--new=${after}`, path]), "Could not write");
}
export async function writeFile(on, path, text) {
  if (!on) await must(exec("mkdir", ["-p", parent(path)]), "Could not make the folder");
  const before = await readTextFile(path, { on });
  if (before === text) return;
  if (on) await must(exec("sh", ["-c", WRITE, "sh", text, on, path]), "Could not write");
  else await writeTextFile(path, text, before);
}
async function createDoc(on, path, doc) {
  if ((await readTextFile(path, { on })) !== null) throw new Error("That already exists.");
  if (!on) await must(exec("mkdir", ["-p", parent(path)]), "Could not make the folder");
  await replace(on, path, null, serialize(doc));
}
async function updateDoc(on, path, kind, change) {
  let failure;
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await readTextFile(path, { on });
    if (text === null) throw new Error("The file is gone.");
    const { doc, error } = parseDoc(text, kind);
    if (error) throw new Error(`${path.split("/").pop()} is ${error}.`);
    const result = change(doc);
    doc.revision += 1;
    try { await replace(on, path, text, serialize(doc)); return { doc, result }; } catch (e) { failure = e; }
  }
  throw new Error(`Could not save: ${message(failure)}`);
}

/** Changes a task and its overview, then reloads it. Returns what `change` returned. */
export async function updateTask(item, change) {
  const { doc, result } = await updateDoc(item.machine, `${item.dir}/task.json`, "task", change);
  await writeFile(item.machine, `${item.dir}/task.md`, taskOverview(doc, projectBy(item.projectKey)?.doc)).catch(() => {});
  await load(item.machine, item);
  return result;
}
export async function createTask(project, doc) {
  const dir = `${project.root}/${project.slug}/${doc.dir}`;
  await createDoc(project.machine, `${dir}/task.json`, doc);
  await writeFile(project.machine, `${dir}/task.md`, taskOverview(doc, project.doc)).catch(() => {});
  await load(project.machine);
  return `${keyOf(project.machine)}|${project.slug}/${doc.dir}`;
}
export async function saveProject(on, existing, fields, notes) {
  let path = existing?.path, name = existing?.slug;
  if (existing) await updateDoc(on, path, "project", (doc) => Object.assign(doc, fields));
  else {
    const root = await rootOf(on), taken = new Set((machineState(on)?.projects ?? []).map((p) => p.slug)), base = slug(fields.name);
    name = base;
    for (let i = 2; taken.has(name); i++) name = `${base}-${i}`;
    path = `${root}/${name}/project.json`;
    await createDoc(on, path, { version: 1, revision: 1, ...fields });
  }
  if (notes !== undefined && notes !== (existing?.notes ?? "")) await writeFile(on, `${parent(path)}/project.md`, notes);
  await load(on);
  return `${keyOf(on)}|${name}`;
}

export const readOutput = (item, file) => readTextFile(`${item.dir}/${file}`, { on: item.machine });

// Personas live on this computer only; their text travels inside each brief.
export const personas = () => data.personas;
export async function loadPersonas() {
  const dir = `${await rootOf(null)}/_personas`;
  const out = await must(sh(`[ -d "$1" ] || { mkdir -p "$1" && cp "$2"/*.md "$1"/; }
for f in "$1"/*.md; do [ -f "$f" ] && printf '\\036F%s\\037' "$(basename "$f" .md)" && cat "$f"; done; exit 0`, [dir, `${appHome()}/mods/sdlc/personas`]), "Could not read personas");
  data.personas = Object.entries(parseScan(out).files).map(([id, text]) => parsePersona(id, text)).sort((a, b) => a.name.localeCompare(b.name));
  bump();
}
export async function savePersona(persona) {
  const id = persona.id ?? slug(persona.name);
  if (!persona.id && data.personas.some((p) => p.id === id)) throw new Error("A persona with that name exists.");
  await writeFile(null, `${await rootOf(null)}/_personas/${id}.md`, personaText(persona));
  await loadPersonas();
  return id;
}

/** Obsidian's own list of vaults on this computer. */
export async function vaults() {
  const text = await readTextFile(`${home()}/Library/Application Support/obsidian/obsidian.json`).catch(() => null)
    ?? await readTextFile(`${home()}/.config/obsidian/obsidian.json`).catch(() => null);
  try { return Object.values(JSON.parse(text ?? "{}").vaults ?? {}).map((v) => v.path).filter(Boolean); } catch { return []; }
}
