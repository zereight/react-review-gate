import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { scan } from '../src/scan.mjs';

const BIN = fileURLToPath(new URL('../bin/propsmell.mjs', import.meta.url));
const made = [];
after(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const write = (dir, files) => {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
};
function repo(before, change) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'propsmell-'));
  made.push(dir);
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...a], { cwd: dir });
  git('init', '-q', '-b', 'main');
  write(dir, { 'README.md': 'x', ...before });
  git('add', '-A');
  git('commit', '-qm', 'before');
  write(dir, change);
  return dir;
}
const found = (before, change) => scan({ cwd: repo(before, change), base: 'main' }).candidates.map((c) => `${c.rule} ${c.name}`);

const card = (props = '', body = '<View />') => `import { View } from 'react-native';\nexport type CardProps = { title: string; ${props} };\nexport const Card = ({ title }: CardProps) => ${body};\n`;
const use = (attrs, from = './card', tag = 'Card', what = '{ Card }') => `import ${what} from '${from}';\nexport const Screen = () => <${tag} title="a" ${attrs} />;\n`;

test('a new prop only one of several call sites passes', () => {
  assert.deepEqual(found({ 'card.tsx': card(), 'a.tsx': use(''), 'b.tsx': use('') }, { 'card.tsx': card('badge?: string'), 'a.tsx': use('badge="1"') }), ['single-caller-prop Card.badge']);
});
test('a prop two call sites pass, a handler, and a component used once are left alone', () => {
  const b = { 'card.tsx': card(), 'a.tsx': use(''), 'b.tsx': use('') };
  assert.deepEqual(found(b, { 'card.tsx': card('badge?: string'), 'a.tsx': use('badge="1"'), 'b.tsx': use('badge="1"') }), []);
  assert.deepEqual(found(b, { 'card.tsx': card('onClose?: () => void; formRef?: object'), 'a.tsx': use('onClose={f} formRef={r}') }), []);
  assert.deepEqual(found({ 'card.tsx': card(), 'a.tsx': use('') }, { 'card.tsx': card('badge?: string'), 'a.tsx': use('badge="1"') }), []);
});
test('props that were already there are not reported when the file is reformatted or renamed', () => {
  const b = { 'card.tsx': card('badge?: string; titleStyle?: object'), 'a.tsx': use('badge="1"'), 'b.tsx': use('') };
  assert.deepEqual(found(b, { 'card.tsx': card('\n\n  titleStyle?: object;\n  badge?: string') }), []);
  const dir = repo(b, { 'ui/card.tsx': card('badge?: string; titleStyle?: object'), 'a.tsx': use('badge="1"', './ui/card'), 'b.tsx': use('', './ui/card') });
  fs.rmSync(path.join(dir, 'card.tsx'));
  execFileSync('git', ['add', '-A'], { cwd: dir });
  assert.deepEqual(scan({ cwd: dir, base: 'main' }).candidates, []);
});
test('call sites are matched by where the import leads, not by name', () => {
  const pkg = (n) => ({ [`packages/${n}/package.json`]: `{"name":"@x/${n}","main":"dist/index.js"}`, [`packages/${n}/src/index.ts`]: "export * from './card';\n", [`packages/${n}/src/card.tsx`]: card() });
  const b = { ...pkg('one'), ...pkg('two'), 'a.tsx': use('', '@x/one'), 'b.tsx': use('', '@x/one'), 'c.tsx': use('', '@x/two') };
  const change = { 'packages/one/src/card.tsx': card('badge?: string') };
  // Same name from another package must not make it look like two callers.
  assert.deepEqual(found(b, { ...change, 'a.tsx': use('badge="1"', '@x/one'), 'c.tsx': use('badge="1"', '@x/two') }), ['single-caller-prop Card.badge']);
  assert.deepEqual(found(b, { ...change, 'c.tsx': use('badge="1"', '@x/two') }), []);
  // Renamed, namespace and compound uses all count.
  assert.deepEqual(found(b, { ...change, 'a.tsx': use('badge="1"', '@x/one', 'Tile', '{ Card as Tile }') }), ['single-caller-prop Card.badge']);
  assert.deepEqual(found(b, { ...change, 'a.tsx': use('badge="1"', '@x/one', 'UI.Card', '* as UI') }), ['single-caller-prop Card.badge']);
  assert.deepEqual(found({ ...b, 'kit.tsx': "import { Card } from '@x/one';\nexport const Kit = Object.assign(() => null, { Card });\n" }, { ...change, 'a.tsx': use('badge="1"', './kit', 'Kit.Card', '{ Kit }') }), ['single-caller-prop Card.badge']);
});
test('tsconfig paths, default exports and memo are followed', () => {
  const b = {
    'tsconfig.json': '{ "compilerOptions": { "baseUrl": ".", "paths": { "~/*": ["./ui/*"] } } } // comment',
    'ui/card.tsx': "import { memo } from 'react';\nfunction Card({ title }: { title: string }) { return <div />; }\nexport default memo(Card);\n",
    'a.tsx': use('', '~/card', 'Tile', 'Tile'), 'b.tsx': use('', '~/card', 'Card', 'Card'),
  };
  assert.deepEqual(found(b, { 'ui/card.tsx': b['ui/card.tsx'].replace('title: string }', 'title: string; badge?: string }'), 'a.tsx': use('badge="1"', '~/card', 'Tile', 'Tile') }), ['single-caller-prop Card.badge']);
});
test('an import that leads nowhere is mentioned instead of dropped', () => {
  const [c] = scan({ base: 'main', cwd: repo({ 'card.tsx': card(), 'a.tsx': use(''), 'b.tsx': use('', '@gone/ui') }, { 'card.tsx': card('badge?: string'), 'a.tsx': use('badge="1"') }) }).candidates;
  assert.match(c.detail, /1 with an import that could not be resolved/);
});
test('a declared dependency with the same name is not a call site, even when it is not installed', () => {
  const b = { 'package.json': '{"dependencies":{"other-ui":"1"}}', 'card.tsx': card(), 'a.tsx': use(''), 'b.tsx': use('', 'other-ui') };
  assert.deepEqual(found(b, { 'card.tsx': card('badge?: string'), 'a.tsx': use('badge="1"') }), []);
});
test('a style prop for an inner part, but not one for the root', () => {
  assert.deepEqual(found({ 'card.tsx': card() }, { 'card.tsx': card('titleStyle?: object; style?: object; containerStyle?: object') }), ['inner-style-prop Card.titleStyle']);
  assert.deepEqual(found({ 'types.ts': 'export interface P { title: string }\n', 'card.tsx': "import type { P } from './types';\nexport const Card = ({ title }: P) => <a>{title}</a>;\n" }, { 'types.ts': 'export interface P { title: string; iconClassName?: string }\n', 'card.tsx': "import type { P } from './types';\nexport const Card = ({ title }: P) => <b>{title}</b>;\n" }), ['inner-style-prop Card.iconClassName']);
});
test('outer margin on the root of a reused component only', () => {
  const sheet = (m, inner = '') => `import { View, StyleSheet } from 'react-native';\nexport const Card = ({ title }) => <View style={s.root}><View style={s.inner} /></View>;\nconst s = StyleSheet.create({ root: { ${m} }, inner: { ${inner} } });\n`;
  const uses = { 'a.tsx': use(''), 'b.tsx': use('') };
  assert.deepEqual(found({ 'card.tsx': sheet(''), ...uses }, { 'card.tsx': sheet('marginTop: 8') }), ['outer-margin Card.marginTop']);
  assert.deepEqual(found({ 'card.tsx': sheet(''), ...uses }, { 'card.tsx': sheet('', 'marginTop: 8') }), []);
  assert.deepEqual(found({ 'card.tsx': sheet('marginTop: 8'), ...uses }, { 'card.tsx': sheet('marginTop: GAP') }), []);
  assert.deepEqual(found({ 'card.tsx': sheet(''), 'a.tsx': use('') }, { 'card.tsx': sheet('marginTop: 8') }), []);
  const tw = (c) => `export const Card = ({ title }) => <div className="${c}" />;\n`;
  assert.deepEqual(found({ 'card.tsx': tw('p-4'), ...uses }, { 'card.tsx': tw('p-4 md:mt-2 mx-auto') }), ['outer-margin Card.md:mt-2']);
});
test('each hand-written color, outside token files', () => {
  const s = (a) => `import { StyleSheet } from 'react-native';\nconst s = StyleSheet.create({ a: { ${a} } });\n`;
  assert.deepEqual(found({ 'x.tsx': s("color: '#111'") }, { 'x.tsx': s("color: '#111', backgroundColor: on ? '#222' : 'red', borderColor: 'transparent'") }), ['raw-color backgroundColor', 'raw-color backgroundColor']);
  assert.deepEqual(found({}, { 'theme/colors.ts': s("color: '#111'") }), []);
  assert.deepEqual(found({}, { 'y.tsx': 'export const Y = () => <Icon color="#fff" className="bg-[#123456]" />;\n' }), ['raw-color className', 'raw-color color']);
});
test('looks disabled but still presses', () => {
  const p = (attrs, tail = '') => ({ 'x.tsx': `export const X = ({ ok }) => <Pressable onPress={send} ${attrs} />;\n${tail}` });
  const hit = ['look-only-disabled X.Pressable'];
  const sheet = 'const DIM = 0.3; const s = StyleSheet.create({ on: { opacity: 1 }, dim: { opacity: DIM } });';
  assert.deepEqual(found({}, p('style={{ opacity: ok ? 1 : 0.3 }}')), hit);
  assert.deepEqual(found({}, p('style={ok ? s.on : s.dim}', sheet)), hit);
  assert.deepEqual(found({}, p('style={[s.on, !ok && s.dim]}', sheet)), hit);
  assert.deepEqual(found({}, p('style={({ pressed }) => ({ opacity: !ok ? 0.3 : pressed ? 0.5 : 1 })}')), hit);
  assert.deepEqual(found({}, { 'x.tsx': "export const X = ({ ok }) => <button onClick={send} className={cn('p-2', { 'opacity-50': !ok })} />;\n" }), ['look-only-disabled X.button']);
  for (const fine of ['style={{ opacity: ok ? 1 : 0.3 }} disabled={!ok}', 'style={{ opacity: ok ? 1 : 0.3 }} {...rest}', 'style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}', 'style={({ pressed }) => [ok && pressed && { opacity: 0.5 }]}', 'style={{ opacity: 0.5 }}'])
    assert.deepEqual(found({}, p(fine)), [], fine);
  assert.deepEqual(found({}, { 'x.tsx': 'export const X = ({ ok }) => <Pressable onPress={ok ? send : undefined} style={{ opacity: ok ? 1 : 0.3 }} />;\n' }), []);
});
test('a file with a syntax error has to be answered for, and tests are skipped', () => {
  assert.deepEqual(found({}, { 'x.tsx': 'export const X = () => <div', 'y.test.tsx': 'const a = <A color="#fff" />;' }), ['unreadable-file ']);
});
test('verify fails until every candidate has a verdict and a reason, and again once the code changes', () => {
  const dir = repo({ 'x.tsx': 'export const X = () => <A />;\n' }, { 'x.tsx': 'export const X = () => <A color="#fff" />;\n' });
  const cli = (...a) => spawnSync(process.execPath, [BIN, ...a, '--base', 'main'], { cwd: dir, encoding: 'utf8' });
  assert.equal(cli('verify', 'a.json').status, 2);
  assert.equal(cli('init', 'a.json').status, 0);
  assert.equal(cli('verify', 'a.json').status, 1);
  const file = path.join(dir, 'a.json');
  const data = JSON.parse(fs.readFileSync(file));
  Object.values(data.answers)[0].verdict = 'ok';
  fs.writeFileSync(file, JSON.stringify(data));
  assert.match(cli('verify', 'a.json').stderr, /reason is missing/);
  Object.values(data.answers)[0].reason = 'No token matches this brand color';
  fs.writeFileSync(file, JSON.stringify(data));
  assert.equal(cli('verify', 'a.json').status, 0);
  write(dir, { 'x.tsx': '\n\nexport const X = () => <A color="#fff" />;\n' });
  assert.equal(cli('verify', 'a.json').status, 0, 'moving the line keeps the answer');
  assert.equal(cli('init', 'a.json').status, 0);
  assert.equal(cli('verify', 'a.json').status, 0, 'init keeps answers');
  write(dir, { 'x.tsx': 'export const X = () => <A color="#eee" />;\n' });
  assert.equal(cli('verify', 'a.json').status, 1);
  assert.equal(spawnSync(process.execPath, [BIN, '--base', 'nope'], { cwd: dir }).status, 2);
});
