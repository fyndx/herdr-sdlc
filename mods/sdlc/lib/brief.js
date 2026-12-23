// What an agent is told. Everything it needs is in this one file, so any agent can follow it.
import { KINDS } from "./presets.js";

/** Failed checks of some runs, with the end of what they printed. */
export const failedChecks = (...runs) => runs.flatMap((r) => r?.checks ?? []).filter((c) => c.state === "failed")
  .map((c) => `\`${c.command}\` in \`${c.folder}\`\n\n\`\`\`\n${(c.tail ?? "").slice(-3000)}\n\`\`\``).join("\n\n");

export function buildBrief({ task, phase, run, project, notes, persona, taskDir, folders, inputs, back, before }) {
  const kind = KINDS[phase.kind] ?? { about: "", writes: true };
  const out = [`# ${phase.title}: ${task.title}`, "", kind.about, ""];
  const section = (title, body) => { if (body?.trim()) out.push(`## ${title}`, "", body.trim(), ""); };
  section("Task", task.description || task.title);
  section(persona ? `Your role: ${persona.name}` : "", persona?.body);
  if (back) section("Sent back: fix this first", [
    `The ${back.title} phase returned this work.`, back.note, back.output && `Read its findings: \`${taskDir}/${back.output}\``, back.checks && `Failing checks:\n\n${back.checks}`,
  ].filter(Boolean).join("\n\n"));
  if (before) section("This phase ran before", [
    before.output && `Its last result, which yours replaces: \`${taskDir}/${before.output}\``, before.checks && `These checks failed after it:\n\n${before.checks}`,
  ].filter(Boolean).join("\n\n"));
  section("Read first", [
    ...inputs.map((i) => `- ${i.title}: \`${taskDir}/${i.output}\``),
    ...(project?.context ?? []).map((c) => `- \`${c}\``),
  ].join("\n"));
  section("Folders", folders.map((f) => {
    const commands = ["test", "lint", "build"].filter((k) => f[k]).map((k) => `  - ${k}: \`${f[k]}\``);
    return [`- ${f.label ? `${f.label}: ` : ""}\`${f.path}\``, ...commands].join("\n");
  }).join("\n"));
  section("Project notes", notes);
  if (persona?.access === "read-only" || !kind.writes) section("Limits", "For this phase only, do not edit, create or delete files in the folders above. Later phases have their own access. The result file below is the only file you write.");
  section("When you finish", `Write your result as Markdown to:\n\n\`${taskDir}/${run.output}\`\n\nWrite it once, complete, as your last step: the file appearing means this phase is ready for review. Start with a short summary, then the details the next phase needs. Say plainly what you did not do or could not verify. Leave the other files in that folder alone, and do not start the next phase.`);
  return out.join("\n");
}

export const firstMessage = (path) => `Read ${path} and follow it.`;
