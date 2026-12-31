import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const run = (cwd, args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'pipe'] });
const tryRun = (cwd, args) => {
  try {
    return run(cwd, args);
  } catch {
    return null;
  }
};
const nul = (text) => text.split('\0').filter(Boolean);

export const SOURCE_RE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
export const isSource = (file) => SOURCE_RE.test(file) && !/\.d\.[cm]?ts$/.test(file);
export const isTestOrStory = (file) =>
  /(?:^|\/)(?:__tests__|__mocks__|__fixtures__|\.storybook)\/|\.(?:test|spec|stories|story|e2e)\.[^/]+$/.test(file);

export function openRepo(cwd) {
  const top = tryRun(cwd, ['rev-parse', '--show-toplevel']);
  if (!top) throw new Error(`${cwd} is not inside a git repository`);
  return fs.realpathSync(top.trim());
}

export function resolveBase(root, requested) {
  const choices = requested
    ? [requested]
    : [tryRun(root, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])?.trim(), 'origin/main', 'origin/master', 'main', 'master'];
  for (const ref of choices.filter(Boolean)) {
    if (ref.startsWith('-') || !tryRun(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])) continue;
    const mergeBase = tryRun(root, ['merge-base', ref, 'HEAD']);
    if (!mergeBase) throw new Error(`No common history between ${ref} and HEAD. In CI, fetch the full history (fetch-depth: 0).`);
    return { ref, sha: mergeBase.trim() };
  }
  throw new Error(requested ? `Base "${requested}" is not a commit` : 'No base branch found. Pass one with --base <ref>');
}

/** Files changed since `sha`, uncommitted and untracked ones included. `before` is null for a new file. */
export function changedFiles(root, sha) {
  const out = [];
  const parts = nul(run(root, ['diff', '--name-status', '-z', '-M', '--diff-filter=AMR', sha]));
  for (let i = 0; i < parts.length; ) {
    const status = parts[i++];
    const before = parts[i++];
    if (status.startsWith('R')) out.push({ file: parts[i++], before });
    else out.push({ file: before, before: status === 'A' ? null : before });
  }
  for (const file of nul(run(root, ['ls-files', '-z', '--others', '--exclude-standard']))) out.push({ file, before: null });
  return out.filter(({ file }) => fs.existsSync(path.join(root, file)));
}

export const listFiles = (root) => [...new Set(nul(run(root, ['ls-files', '-z', '-c', '-o', '--exclude-standard'])))];
export const readAt = (root, sha, file) => tryRun(root, ['show', `${sha}:${file}`]);
