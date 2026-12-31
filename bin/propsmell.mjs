#!/usr/bin/env node
import fs from 'node:fs';
import { parseArgs } from 'node:util';

const HELP = `propsmell: find React component API smells a change adds

  propsmell [scan] [--base <ref>] [--json]        list the candidates
  propsmell init <file> [--base <ref>]            write a file to answer them in
  propsmell verify <file> [--base <ref>]          fail unless every one is answered

A candidate is a question, not a verdict. Answer "issue" or "ok" with a reason.
Compares the working tree, uncommitted files included, with where it left <ref>
(default: origin's default branch).

Exit codes: 0 done, 1 answers missing, 2 could not run`;

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { base: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } },
  });
  const [command = 'scan', file, ...rest] = positionals;
  if (values.help) console.log(HELP);
  else if (values.version) console.log(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
  else {
    if (!['scan', 'init', 'verify'].includes(command)) throw new Error(`Unknown command "${command}". See propsmell --help`);
    if (rest.length || (command === 'scan' ? file : !file)) throw new Error(command === 'scan' ? 'scan takes no file' : `Usage: propsmell ${command} <file>`);
    await main(command, file, values);
  }
} catch (error) {
  console.error(`propsmell: ${error.message}`);
  process.exitCode = 2;
}

async function main(command, file, { base, json }) {
  const { scan, verify } = await import('../src/scan.mjs');
  const { RULES } = await import('../src/rules.mjs');
  const result = scan({ base });
  const { candidates } = result;
  const s = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  if (command === 'scan') {
    if (json) return console.log(JSON.stringify(result, null, 2));
    for (const c of candidates) console.log(`${c.file}:${c.line}  ${c.rule}\n  ${c.text}${c.detail ? ` (${c.detail})` : ''}\n  ${RULES[c.rule]}\n`);
    return console.log(`${s(candidates.length, 'candidate')} in ${s(result.filesChecked, 'changed file')}, compared with ${result.base}`);
  }

  const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { answers: {} };
  if (command === 'init') {
    const answers = {};
    for (const c of candidates)
      answers[c.id] = { at: `${c.file}:${c.line}`, found: c.detail ? `${c.text} (${c.detail})` : c.text, question: RULES[c.rule], verdict: '', reason: '', ...pick(saved.answers?.[c.id]) };
    fs.writeFileSync(file, `${JSON.stringify({ answers }, null, 2)}\n`);
    return console.log(`Wrote ${s(candidates.length, 'candidate')} to ${file}`);
  }

  if (!fs.existsSync(file)) throw new Error(`${file} does not exist. Create it with: propsmell init ${file}`);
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
