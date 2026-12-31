#!/usr/bin/env node
import fs from 'node:fs';
import { parseArgs } from 'node:util';

const HELP = `react-review-gate: list what a React change needs an answer for, and fail until it has one

  react-review-gate [scan] [--base <ref>] [--json]        list the candidates
  react-review-gate init <file> [--base <ref>]            write a file to answer them in
  react-review-gate verify <file> [--base <ref>]          fail unless every one is answered

A candidate is a question, not a verdict. Answer "issue" or "ok" with a reason.
Compares the working tree, uncommitted files included, with where it left <ref>
(default: origin's default branch).

  --eslint         add new React messages from the project's own ESLint config
  --react-doctor   add new React Doctor diagnostics (install it first)

verify also uses the linters the answer file was made with.

Exit codes: 0 done, 1 answers missing, 2 could not run`;

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { base: { type: 'string' }, eslint: { type: 'boolean' }, 'react-doctor': { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } },
  });
  const [command = 'scan', file, ...rest] = positionals;
  if (values.help) console.log(HELP);
  else if (values.version) console.log(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
  else {
    if (!['scan', 'init', 'verify'].includes(command)) throw new Error(`Unknown command "${command}". See react-review-gate --help`);
    if (rest.length || (command === 'scan' ? file : !file)) throw new Error(command === 'scan' ? 'scan takes no file' : `Usage: react-review-gate ${command} <file>`);
    await main(command, file, values);
  }
} catch (error) {
  console.error(`react-review-gate: ${error.message}`);
  process.exitCode = 2;
}

async function main(command, file, { base, json, eslint, 'react-doctor': reactDoctor }) {
  const { review, verify } = await import('../src/scan.mjs');
  const { RULES } = await import('../src/rules.mjs');
  if (command === 'verify' && !fs.existsSync(file)) throw new Error(`${file} does not exist. Create it with: react-review-gate init ${file}`);
  const saved = command !== 'scan' && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { answers: {} };
  const uses = { eslint: Boolean(eslint || saved.linters?.includes('eslint')), reactDoctor: Boolean(reactDoctor || saved.linters?.includes('react-doctor')) };
  const result = await review({ base, ...uses });
  for (const note of result.notes) console.error(`react-review-gate: ${note}`);
  const ask = (c) => RULES[c.rule] ?? 'A linter reports this as new. Is it a real problem here?';
  const { candidates } = result;
  const s = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  if (command === 'scan') {
    if (json) return console.log(JSON.stringify(result, null, 2));
    for (const c of candidates) console.log(`${c.file}:${c.line}  ${c.rule}\n  ${c.text}${c.detail ? ` (${c.detail})` : ''}\n  ${ask(c)}\n`);
    return console.log(`${s(candidates.length, 'candidate')} in ${s(result.filesChecked, 'changed file')}, compared with ${result.base}`);
  }

  if (command === 'init') {
    const answers = {};
    for (const c of candidates)
      answers[c.id] = { at: `${c.file}:${c.line}`, found: c.detail ? `${c.text} (${c.detail})` : c.text, question: ask(c), verdict: '', reason: '', ...pick(saved.answers?.[c.id]) };
    fs.writeFileSync(file, `${JSON.stringify({ linters: [uses.eslint && 'eslint', uses.reactDoctor && 'react-doctor'].filter(Boolean), answers }, null, 2)}\n`);
    return console.log(`Wrote ${s(candidates.length, 'candidate')} to ${file}`);
  }

  const missing = verify(candidates, saved);
  for (const m of missing) console.error(`${m.file}:${m.line}  ${m.rule}: ${m.problem}\n  ${m.id}`);
  const issues = candidates.filter((c) => saved.answers?.[c.id]?.verdict === 'issue').length;
  if (missing.length) {
    console.error(`\n${missing.length} of ${s(candidates.length, 'candidate')} still need an answer`);
    process.exitCode = 1;
  } else console.log(`All ${s(candidates.length, 'candidate')} answered, ${s(issues, 'issue')}`);
}

function pick(answer) {
  return answer ? { verdict: answer.verdict ?? '', reason: answer.reason ?? '' } : {};
}
