// Phase kinds and the presets a new task can start from.
export const KINDS = {
  plan: { title: "Plan", about: "Understand the task and write a concrete plan. Do not change code.", writes: false },
  investigate: { title: "Investigate", about: "Reproduce the problem and find its root cause. Do not fix it yet.", writes: false },
  design: { title: "Design", about: "Decide the interfaces, data and trade-offs. Do not change code.", writes: false },
  code: { title: "Code", about: "Implement the task, following the earlier outputs.", writes: true },
  test: { title: "Test", about: "Add or update tests, run them, and report the real results.", writes: true },
  review: { title: "Review", about: "Review the changes made for this task. Do not change code.", writes: false },
  docs: { title: "Docs", about: "Update the documentation this task affects.", writes: true },
  ship: { title: "Ship", about: "Prepare the change for release. Ask before pushing, merging or publishing.", writes: true },
};

export const PRESETS = {
  feature: { title: "Feature", phases: ["plan", "code", "test", "review"] },
  bug: { title: "Bug", phases: ["investigate", "code", "review"] },
  refactor: { title: "Refactor", phases: ["plan", "code", "review"] },
  docs: { title: "Docs", phases: ["docs", "review"] },
  spike: { title: "Spike", phases: ["investigate", "plan"] },
};

/** Phases for a task from a list of kinds; repeated kinds get "Code 2". */
export function phasesFrom(kinds) {
  const seen = {};
  return kinds.filter((k) => KINDS[k]).map((kind) => {
    const n = (seen[kind] = (seen[kind] ?? 0) + 1);
    return { id: n === 1 ? kind : `${kind}-${n}`, kind, title: n === 1 ? KINDS[kind].title : `${KINDS[kind].title} ${n}`, state: "open", approval: null, runs: [] };
  });
}
