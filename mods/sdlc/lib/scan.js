// One shell command reads a storage folder, here or on another machine, and gives the same answer.
// Records are separated by control characters, which JSON never contains unescaped.
export const SCAN = `cd "$1" 2>/dev/null || exit 0
emit() { [ -f "$1" ] && printf '\\036F%s\\037' "$1" && cat "$1"; }
if [ -n "$2" ]; then set -- "$1" "$2"; emit "$2/task.json"
  for f in "$2"/*.md; do [ -s "$f" ] && printf '\\036S%s\\037' "$f" && cksum <"$f"; done
else
  for f in */project.json */project.md */*/task.json; do emit "$f"; done
  for f in */*/[0-9][0-9]-*.md; do [ -s "$f" ] && printf '\\036S%s\\037' "$f" && cksum <"$f"; done
fi
exit 0`;

export function parseScan(out) {
  const files = {}, sums = {};
  for (const record of out.split("\x1e").slice(1)) {
    const at = record.indexOf("\x1f"), path = record.slice(1, at), body = record.slice(at + 1);
    if (record[0] === "F") files[path] = body;
    else sums[path] = body.trim().replace(/\s+/g, "-");
  }
  return { files, sums };
}

/** Paths in a git summary: committed and uncommitted changes since `base`, plus new files. */
export const CHANGES = `git rev-parse --git-dir >/dev/null 2>&1 || exit 3
git --no-optional-locks diff --numstat "$1" -- . 2>/dev/null | head -n 500
printf '\\036'
git ls-files --others --exclude-standard | head -n 500`;

export function parseChanges(out) {
  const [diff = "", fresh = ""] = out.split("\x1e");
  const files = diff.split("\n").filter(Boolean).map((l) => { const [a, d, ...p] = l.split("\t"); return { path: p.join("\t"), add: Number(a) || 0, del: Number(d) || 0 }; });
  for (const path of fresh.split("\n").filter(Boolean)) files.push({ path, add: 0, del: 0, fresh: true });
  return { files, add: files.reduce((n, f) => n + f.add, 0), del: files.reduce((n, f) => n + f.del, 0) };
}

/** Identifies the exact code: commit, uncommitted edits and new files. */
export const CODE_SUM = `git rev-parse --git-dir >/dev/null 2>&1 || exit 3
{ git rev-parse HEAD 2>/dev/null; git --no-optional-locks diff HEAD 2>/dev/null; git ls-files --others --exclude-standard -z | xargs -0 cksum 2>/dev/null; } | cksum`;
