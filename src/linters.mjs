import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Other rules are for the project's own lint run. These are about how React is used.
const REACT_RULE = /^(?:@eslint-react|react|jsx-a11y|@tanstack\/(?:eslint-plugin-)?query)/;
// The two @shadcn/lint rules that need judgment. Its others are plain style fixes.
const DESIGN_RULE = /^(?:@?shadcn(?:\/lint)?)\/no-(?:restyle|raw-colors)$/;
const asked = (rule) => REACT_RULE.test(rule) || DESIGN_RULE.test(rule);
const FLAT = ['js', 'mjs', 'cjs', 'ts', 'mts', 'cts'].map((e) => `eslint.config.${e}`);

const firstLine = (text) => text.trim().split('\n')[0];
const finding = (file, line, rule, message, extra = '') => ({
  rule,
  file,
  line: line ?? 1,
  name: '',
  key: `${rule} ${message.replace(/\d+/g, '#')}${extra}`,
  text: `${firstLine(message)}${extra}`,
});

function flatRoot(root, file) {
  for (let dir = path.dirname(path.join(root, file)); ; dir = path.dirname(dir)) {
    if (FLAT.some((f) => fs.existsSync(path.join(dir, f)))) return dir;
    if (dir === root || dir === path.dirname(dir)) return null;
  }
}

/**
 * Lints both versions of each changed file with the project's own ESLint and config, and
 * returns the React and design system messages only the new version has. A new disable comment counts too.
 */
export async function eslint(root, files, notes) {
  const out = [];
  const engines = new Map();
  let active = false;
  const home = process.cwd();
  try {
    for (const { file, before, after } of files) {
      const flat = flatRoot(root, file);
      const cwd = flat ?? root;
      process.chdir(cwd); // parser options such as `project` are relative to it
      if (!engines.has(cwd)) {
        let entry;
        try {
          entry = createRequire(path.join(root, file)).resolve('eslint');
        } catch {
          throw new Error(`--eslint needs ESLint installed in the project, and it was not found from ${file}`);
        }
        const loaded = await import(pathToFileURL(entry).href);
        const api = loaded.ESLint ? loaded : loaded.default;
        const useFlatConfig = process.env.ESLINT_USE_FLAT_CONFIG ? process.env.ESLINT_USE_FLAT_CONFIG === 'true' : Boolean(flat);
        const ESLint = api.loadESLint ? await api.loadESLint({ useFlatConfig }) : api.ESLint;
        engines.set(cwd, new ESLint({ cwd }));
      }
      const engine = engines.get(cwd);
      const filePath = path.join(root, file);
      if (await engine.isPathIgnored(filePath)) continue;
      const config = await engine.calculateConfigForFile(filePath);
      if (Object.entries(config?.rules ?? {}).some(([name, level]) => REACT_RULE.test(name) && ![0, 'off'].includes([level].flat()[0]))) active = true;

      const messages = async (text) => {
        const [result] = await engine.lintText(text, { filePath });
        const pick = (list, extra) => (list ?? []).filter((m) => asked(m.ruleId ?? '')).map((m) => finding(file, m.line, m.ruleId, m.message, extra));
        const fatal = (result?.messages ?? []).filter((m) => m.fatal).map((m) => ({ ...finding(file, m.line, 'unchecked-by-linter', `ESLint could not read this file: ${m.message}`), always: true }));
        return [...fatal, ...pick(result?.messages), ...pick(result?.suppressedMessages, ' (silenced by a disable comment)')];
      };
      const had = new Map();
      if (before !== null) for (const m of await messages(before)) had.set(m.key, (had.get(m.key) ?? 0) + 1);
      for (const m of await messages(after)) {
        const left = had.get(m.key) ?? 0;
        if (left > 0 && !m.always) had.set(m.key, left - 1);
        else out.push(m);
      }
    }
  } finally {
    process.chdir(home);
  }
  if (files.length && !active) notes.push('ESLint ran, but its config turns on no React rules for the changed files. Add eslint-plugin-react-hooks to get hook checks.');
  return out;
}

/**
 * React Doctor's problems on the lines this change touches. Its `--scope changed` would compare
 * both versions, but takes minutes on very large files. Score, telemetry and package lookups are off.
 */
export function reactDoctor(root, sha) {
  let bin;
  try {
    // Its `exports` hides package.json from resolve(), so look in the folders Node would search.
    const manifest = createRequire(path.join(root, 'package.json')).resolve.paths('react-doctor').map((dir) => path.join(dir, 'react-doctor/package.json')).find((f) => fs.existsSync(f));
    const { bin: bins } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    bin = path.join(path.dirname(manifest), typeof bins === 'string' ? bins : bins['react-doctor']);
  } catch {
    throw new Error('--react-doctor needs react-doctor installed in the project (npm i -D react-doctor)');
  }
  const args = [bin, '.', '--json', '--scope', 'lines', '--base', sha, '--include-untracked', '--no-telemetry', '--no-supply-chain', '--max-duration', '120', '-y'];
  const run = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 180_000 });
  let report;
  try {
    report = JSON.parse(run.stdout);
  } catch {
    throw new Error(`react-doctor did not return a report: ${firstLine(run.stderr || run.error?.message || `exit ${run.status}`)}`);
  }
  if (!report.ok || !Array.isArray(report.projects)) throw new Error(`react-doctor failed: ${report.error?.message ?? 'unknown report format'}`);
  // Without a diff it would report every old problem as new.
  if (report.projects.length && !report.diff) throw new Error('react-doctor could not compare with the base');
  const real = fs.realpathSync(root);
  return report.projects.flatMap((p) => {
    // Paths are relative to the package, not to the repository.
    const at = (file) => path.relative(real, path.resolve(root, p.directory, file)).split(path.sep).join('/');
    const out = p.diagnostics.map((d) => finding(at(d.filePath), d.line, `${d.plugin}/${d.rule}`, d.message));
    const skipped = [...(p.skippedChecks ?? []), ...Object.values(p.skippedCheckReasons ?? {})];
    // It still exits 0 with no problems when a file timed out.
    if (p.complete === false || skipped.length) out.push({ ...finding(at('package.json'), 1, 'unchecked-by-linter', `react-doctor skipped something: ${skipped.join('; ') || 'no reason given'}`), always: true });
    return out;
  });
}
