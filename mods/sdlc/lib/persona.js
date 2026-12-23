// Personas: Markdown files with a small frontmatter. Unknown fields are kept out, not guessed at.
export function parsePersona(id, text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text ?? "");
  const head = {};
  for (const line of (m?.[1] ?? "").split(/\r?\n/)) {
    const at = line.indexOf(":");
    if (at > 0) head[line.slice(0, at).trim()] = line.slice(at + 1).trim().replace(/^"(.*)"$/, "$1");
  }
  return {
    id, name: head.name || id,
    phases: (head.phases ?? "").replace(/^\[|\]$/g, "").split(",").map((s) => s.trim()).filter(Boolean),
    agent: head.agent || null, model: head.model || null,
    access: head.access === "read-only" ? "read-only" : "write",
    body: (m ? m[2] : text ?? "").trim(),
  };
}

export const personaText = (p) =>
  `---\nname: ${p.name.replace(/\s+/g, " ")}\nphases: [${p.phases.join(", ")}]\nagent: ${p.agent ?? ""}\nmodel: ${p.model ?? ""}\naccess: ${p.access}\n---\n${p.body.trim()}\n`;

/** Your pick, else the project's, else the global default, else the first persona made for this kind. */
export function choosePersona(kind, personas, { pick, project = {}, global = {} } = {}) {
  for (const id of [pick, project[kind], global[kind]]) {
    const found = id && personas.find((p) => p.id === id);
    if (found) return found;
  }
  return personas.find((p) => p.phases.includes(kind)) ?? null;
}

/** The persona's agent if it is installed; null means the person has to choose. */
export function chooseAgent(persona, agents) {
  const installed = agents.filter((a) => a.installed);
  if (persona?.agent) return installed.find((a) => a.key === persona.agent) ?? null;
  return installed[0] ?? null;
}
