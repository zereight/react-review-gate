import { createHash } from 'node:crypto';
import { changedFiles, isSource, isTestOrStory, listFiles, openRepo, readAllAt, resolveBase } from './git.mjs';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { EXTENSIONS, Project, readModule } from './project.mjs';
import { eslint, reactDoctor } from './linters.mjs';
import { guide, inspect, inspectSheet } from './rules.mjs';
import { isSheet, isStyled, readSheet } from './styles.mjs';

const MIN_CALL_SITES = 2; // fewer, and the component is not reused, so reuse rules do not apply

/** The built-in rules only. */
export const scan = (options) => finish(collect(options));

/** The built-in rules plus the linters asked for. */
export async function review(options = {}) {
  const result = collect(options);
  const { root, from, changed, oldText } = result;
  const notes = [];
  if (options.eslint) {
    const files = changed.filter((c) => isSource(c.file)).map((c) => ({ file: c.file, before: c.before && oldText.get(c.before), after: fs.readFileSync(path.join(root, c.file), 'utf8') }));
    result.found.push(...(await eslint(root, files, notes)));
  }
  if (options.reactDoctor) {
    const own = new Set(changed.map((c) => c.file));
    const has = new Set(result.found.map((f) => `${f.file}:${f.line}:${f.rule.split('/').at(-1)}`));
    // Both linters know exhaustive-deps and friends. One question is enough.
    result.found.push(...reactDoctor(root, from.sha).filter((f) => f.always || own.has(f.file) && !has.has(`${f.file}:${f.line}:${f.rule.split('/').at(-1)}`)));
  }
  return { ...finish(result), notes };
}

function collect({ cwd = process.cwd(), base } = {}) {
  const root = openRepo(cwd);
  const from = resolveBase(root, base);
  const changed = changedFiles(root, from.sha).filter((c) => (isSource(c.file) || isSheet(c.file)) && !isTestOrStory(c.file));
  const project = new Project(root, listFiles(root));
  const renamed = new Map(changed.map((c) => [c.file, c.before]));

  const oldText = readAllAt(root, from.sha, changed.map((c) => c.before).filter(Boolean));
  const old = new Map();
  const before = (file) => {
    if (!renamed.has(file)) return isSheet(file) ? project.sheet(file) : project.module(file);
    if (!old.has(file)) {
      const was = renamed.get(file);
      const text = was && oldText.get(was);
      old.set(file, text === null ? null : isSheet(file) ? readSheet(text) : readModule(file, text));
    }
    return old.get(file);
  };
  const after = (file) => (isSheet(file) ? project.sheet(file) : project.module(file));

  // An old import may name a file this change moved.
  const movedTo = new Map(changed.filter((c) => c.before && c.before !== c.file).map((c) => [c.before, c.file]));
  const resolveBefore = (spec, file) => {
    if (movedTo.size && spec.startsWith('.')) {
      const target = path.posix.join(path.posix.dirname(renamed.get(file) ?? file), spec);
      for (const end of ['', ...EXTENSIONS, ...EXTENSIONS.map((e) => `/index${e}`)]) {
        if (movedTo.has(target + end)) return movedTo.get(target + end);
        if (project.known.has(target + end)) return target + end;
      }
    }
    return project.resolve(spec, file);
  };
  const loader = (open, resolve) => {
    const find = (kind) => (file, { from: spec, name }) => {
      const target = resolve(spec, file);
      if (!target || target === 'external' || isSheet(target)) return null;
      const hit = project.findExport(target, name);
      const mod = hit?.file && open(hit.file);
      return mod?.[kind].has(hit.local) ? { mod, type: mod.types.get(hit.local), value: mod.values.get(hit.local) } : null;
    };
    const sheet = (file, spec) => {
      const target = resolve(spec, file);
      const read = target && isSheet(target) && open(target);
      return read ? { file: target, sheet: read } : null;
    };
    const component = (file, tagName) => {
      if (ts.isIdentifier(tagName) && /^[a-z]/.test(tagName.text)) return null;
      const hit = project.findTag(file, tagName);
      const mod = hit?.file && !hit.namespace && open(hit.file);
      return mod && !mod.broken ? { mod, name: hit.local } : null;
    };
    return { type: find('types'), value: find('values'), sheet, component };
  };
  const loadBefore = loader(before, resolveBefore);
  const loadAfter = loader(after, (spec, file) => project.resolve(spec, file));

  let found = [];
  const look = (file, version, load) => (isSheet(file) ? inspectSheet(file, version) : inspect(version, load));
  for (const file of [...changed.map((c) => c.file), ...importersOf(project, changed.map((c) => c.file))]) {
    const mod = after(file);
    if (!mod) continue;
    const was = before(file);
    const had = new Map();
    if (was && !was.broken) for (const f of look(file, was, loadBefore)) had.set(f.key, (had.get(f.key) ?? 0) + 1);
    for (const f of look(file, mod, loadAfter)) {
      const left = had.get(f.key) ?? 0;
      if (left > 0) had.set(f.key, left - 1);
      else found.push({ ...f, file });
    }
  }

  if (found.some((f) => f.component)) {
    const uses = project.usages(isTestOrStory);
    found = found.filter((f) => {
      if (!f.component) return true;
      const known = uses.found.get(`${f.home ?? f.file}#${f.component}`) ?? [];
      const maybe = uses.unresolved.get(f.component) ?? [];
      if (known.length + maybe.length < MIN_CALL_SITES) return false;
      if (f.rule === 'overridden-style') return true;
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

  return { root, from, changed, found, oldText };
}

function finish({ from, changed, found }) {
  const seen = new Map();
  const candidates = found
    .map(({ rule, name, line, at, file, text, detail = '', proof = '' }) => {
      // No line numbers or call-site totals, so unrelated edits do not void an answer.
      const hash = createHash('sha256').update(`${text}\0${proof}`).digest('hex').slice(0, 6);
      let id = `${rule}:${file}:${name}@${hash}`;
      const n = (seen.get(id) ?? 0) + 1;
      seen.set(id, n);
      if (n > 1) id += `#${n}`;
      return { id, rule, file: at ?? file, line, name, text, detail, ...guide(rule) };
    })
    .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.id.localeCompare(b.id));
  return { base: from.ref, baseSha: from.sha, filesChecked: changed.length, candidates };
}

/** Unchanged components that import a changed stylesheet, styled component or props type. */
function importersOf(project, changed) {
  const styles = new Set(changed.filter((f) => isSheet(f) || project.module(f)?.types.size || [...(project.module(f)?.values.values() ?? [])].some(isStyled)));
  if (!styles.size) return [];
  const skip = new Set(changed);
  return project.files.filter((file) => {
    if (skip.has(file) || !/\.[jt]sx?$/.test(file) || isTestOrStory(file)) return false;
    const mod = project.module(file);
    return mod && [...mod.sheets, ...[...mod.imports.values()].map((i) => i.from)].some((spec) => styles.has(project.resolve(spec, file)));
  });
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
