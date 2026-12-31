import { createHash } from 'node:crypto';
import { changedFiles, isSource, isTestOrStory, listFiles, openRepo, readAt, resolveBase } from './git.mjs';
import { Project, readModule } from './project.mjs';
import { inspect } from './rules.mjs';

const MIN_CALL_SITES = 2; // fewer, and the component is not reused, so reuse rules do not apply

export function scan({ cwd = process.cwd(), base } = {}) {
  const root = openRepo(cwd);
  const from = resolveBase(root, base);
  const changed = changedFiles(root, from.sha).filter((c) => isSource(c.file) && !isTestOrStory(c.file));
  const project = new Project(root, listFiles(root));
  const renamed = new Map(changed.map((c) => [c.file, c.before]));

  const old = new Map();
  const before = (file) => {
    if (!old.has(file)) {
      const path = renamed.has(file) ? renamed.get(file) : file;
      const text = path && readAt(root, from.sha, path);
      old.set(file, text === null ? null : readModule(file, text));
    }
    return old.get(file);
  };
  const typeLoader = (open) => (file, { from: spec, name }) => {
    const target = project.resolve(spec, file);
    if (!target || target === 'external') return null;
    const hit = project.findExport(target, name);
    const mod = hit?.file && open(hit.file);
    const type = mod?.types.get(hit.local);
    return type ? { mod, type } : null;
  };

  let found = [];
  for (const { file } of changed) {
    const mod = project.module(file);
    if (!mod) continue;
    const was = before(file);
    const had = new Map();
    if (was && !was.broken) for (const f of inspect(was, typeLoader(before))) had.set(f.key, (had.get(f.key) ?? 0) + 1);
    for (const f of inspect(mod, typeLoader((p) => project.module(p)))) {
      const left = had.get(f.key) ?? 0;
      if (left > 0) had.set(f.key, left - 1);
      else found.push({ ...f, file });
    }
  }

  if (found.some((f) => f.component)) {
    const uses = project.usages(isTestOrStory);
    found = found.filter((f) => {
      if (!f.component) return true;
      const known = uses.found.get(`${f.file}#${f.component}`) ?? [];
      const maybe = uses.unresolved.get(f.component) ?? [];
      if (known.length + maybe.length < MIN_CALL_SITES) return false;
      if (f.rule === 'outer-margin') {
        f.detail = `${known.length} call site${known.length === 1 ? '' : 's'}`;
      } else {
        const passing = [...known, ...maybe].filter((u) => u.props.has(f.prop));
        if (passing.length !== 1) return false;
        const spreads = known.filter((u) => u.spread && !u.props.has(f.prop)).length;
        f.proof = passing[0].file;
        f.detail = `passed at ${passing[0].file}:${passing[0].line}, 1 of ${known.length + maybe.length} call sites`;
        if (spreads) f.detail += `; ${spreads} more with {...props}, which may pass it too`;
      }
      if (maybe.length) f.detail += `; ${maybe.length} with an import that could not be resolved`;
      return true;
    });
  }

  const seen = new Map();
  const candidates = found
    .map(({ rule, name, line, at, file, text, detail = '', proof = '' }) => {
      // No line numbers or call-site totals, so unrelated edits do not void an answer.
      const hash = createHash('sha256').update(`${text}\0${proof}`).digest('hex').slice(0, 6);
      let id = `${rule}:${file}:${name}@${hash}`;
      const n = (seen.get(id) ?? 0) + 1;
      seen.set(id, n);
      if (n > 1) id += `#${n}`;
      return { id, rule, file: at ?? file, line, name, text, detail };
    })
    .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.id.localeCompare(b.id));
  return { base: from.ref, baseSha: from.sha, filesChecked: changed.length, candidates };
}

/** Returns what is still missing. An empty list means every candidate has an answer. */
export function verify(candidates, answers) {
  const given = answers?.answers ?? {};
  return candidates.flatMap((c) => {
    const a = given[c.id];
    if (!a) return [{ ...c, problem: 'not answered' }];
    if (a.verdict !== 'issue' && a.verdict !== 'ok') return [{ ...c, problem: 'verdict must be "issue" or "ok"' }];
    if (typeof a.reason !== 'string' || a.reason.trim().length < 10) return [{ ...c, problem: 'reason is missing or too short' }];
    return [];
  });
}
