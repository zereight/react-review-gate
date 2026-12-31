import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { review, scan } from '../src/scan.mjs';

const BIN = fileURLToPath(new URL('../bin/react-review-gate.mjs', import.meta.url));
const made = [];
after(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const write = (dir, files) => {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
};
function repo(before, change) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'react-review-gate-'));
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
test('Omit, Pick and class props are read, and lazy call sites count', () => {
  const uses = { 'a.tsx': use(''), 'b.tsx': use(''), 'c.tsx': use('') };
  const one = (make, a = use('note="x"')) => found({ 'card.tsx': make(''), ...uses }, { 'card.tsx': make('note?: string'), 'a.tsx': a });
  const hit = ['single-caller-prop Card.note'];
  const fn = (type) => (p) => `type Base = { title: string; x?: number; ${p} };\nexport const Card = ({ title }: ${type}) => <a>{title}</a>;\nexport default Card;\n`;
  assert.deepEqual(one(fn("Omit<Base, 'x'>")), hit);
  assert.deepEqual(one(fn("Omit<Base, 'x' | 'note'>")), []);
  assert.deepEqual(one(fn("Pick<Base, 'title' | 'note'>")), hit);
  assert.deepEqual(one(fn("Pick<Base, 'title'>")), []);
  assert.deepEqual(one(fn("Omit<Base, 'x' | 'note'> & { note?: string }")), [], 'it was declared before too');
  assert.deepEqual(one((p) => `import React from 'react';\nexport class Card extends React.Component<{ title: string; ${p} }> { render() { return <a>{this.props.title}</a>; } }\n`), hit);
  const lazy = (load) => `const Card = React.lazy(() => ${load});\nexport const S = () => <Card title="a" note="x" />;\n`;
  assert.deepEqual(one(fn('Base'), lazy("import('./card')")), hit);
  assert.deepEqual(one(fn('Base'), lazy("import('./card').then((m) => ({ default: m.Card }))")), hit);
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
  assert.deepEqual(found({ 'card.tsx': sheet(''), ...uses }, { 'card.tsx': sheet('marginTop: theme.gap') }), ['outer-margin Card.marginTop']);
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
const page = { 'a.tsx': use(''), 'b.tsx': use('') };
const comp = (imports, root, tail = '') => `${imports}\nexport const Card = ({ title, ok }) => ${root};\n${tail}`;
test('margins in CSS Modules, SCSS and plain CSS, even when only the stylesheet changed', () => {
  const at = (before, change) => scan({ cwd: repo({ ...page, ...before }, change), base: 'main' }).candidates.map((c) => `${c.rule} ${c.name} ${c.file}:${c.line}`);
  const mod = comp("import s from './card.module.css';", '<div className={clsx(s.root, ok && s.on)}><i className={s.inner} /></div>');
  assert.deepEqual(at({ 'card.tsx': mod, 'card.module.css': '.root {}\n.inner {}\n' }, { 'card.module.css': '.root {\n  margin-top: 8px;\n}\n.inner { margin: 4px }\n' }), ['outer-margin Card.marginTop card.module.css:2']);
  assert.deepEqual(at({ 'card.tsx': mod, 'card.module.css': '' }, { 'card.module.css': '.root { margin: 0 auto }\n.root .inner, .root > p { margin: 4px }\n' }), []);
  const plain = comp("import './card.scss';", '<div className="card big" />');
  assert.deepEqual(at({ 'card.tsx': plain, 'card.scss': '' }, { 'card.scss': '// note\n.card {\n  &__title { margin: 1px }\n  @media (min-width: 9px) { margin-bottom: $gap; }\n}\n' }), ['outer-margin Card.marginBottom card.scss:4']);
  const alias = comp("import s from '@/card.module.css';", "<div className={s['root']} />");
  assert.deepEqual(at({ 'tsconfig.json': '{"compilerOptions":{"paths":{"@/*":["./css/*"]}}}', 'card.tsx': alias, 'css/card.module.css': '' }, { 'css/card.module.css': '.root { margin: 1px }' }), ['outer-margin Card.margin css/card.module.css:1']);
});
test('a moved stylesheet is not a new margin or color', () => {
  const css = '.root { margin: 8px; color: #123456; padding: 1px 2px 3px 4px }\n';
  const dir = repo({ ...page, 'card.tsx': comp("import s from './card.module.css';", '<div className={s.root} />'), 'card.module.css': css }, { 'card.tsx': comp("import s from './css/card.module.css';", '<div className={s.root} />'), 'css/card.module.css': css });
  fs.rmSync(path.join(dir, 'card.module.css'));
  execFileSync('git', ['add', '-A'], { cwd: dir });
  assert.deepEqual(scan({ cwd: dir, base: 'main' }).candidates, []);
});
test('margins in styled-components and Emotion', () => {
  const styled = (css) => comp("import styled from 'styled-components';", '<Root><Title /></Root>', `const Root = styled.div<{ on: boolean }>\`${css}\`;\nconst Title = styled.b\`margin: 1px;\`;\n`);
  assert.deepEqual(found({ ...page, 'card.tsx': styled('') }, { 'card.tsx': styled('\n  ${mixin}\n  margin-top: ${(p) => p.gap}px;\n  &:hover { margin-left: 1px; }\n') }), ['outer-margin Card.marginTop']);
  const parts = { ...page, 'card.tsx': comp("import * as S from './card.styles';", '<S.Root />') };
  const file = (css) => `import styled from '@emotion/styled';\nexport const Root = styled('div')(${css});\n`;
  assert.deepEqual(found({ ...parts, 'card.styles.ts': file('{}') }, { 'card.styles.ts': file('({ theme }) => ({ marginTop: theme.gap })') }), ['outer-margin Card.marginTop']);
  for (const css of ['{{ margin: 8 }}', '{css`margin: 8px;`}']) assert.deepEqual(found({ ...page, 'card.tsx': comp('', '<div />') }, { 'card.tsx': comp('', `<div css=${css} />`) }), ['outer-margin Card.margin'], css);
  const self = (css) => `import styled from 'styled-components';\nexport const Card = styled.div\`${css}\`;\n`;
  assert.deepEqual(found({ ...page, 'card.tsx': self('') }, { 'card.tsx': self('margin: 8px;') }), ['outer-margin Card.margin']);
});
test('colors in stylesheets and templates, but not token definitions', () => {
  const css = '.a { border: 1px solid #eee; color: var(--x, #fff); background: url(#abc) }\n.b { color: white; white-space: nowrap; animation: red 1s; box-shadow: 0 0 1px rgba(0, 0, 0, 0.5) }\n:root { --brand: #123 }\n$brand: #123;\n';
  assert.deepEqual(found({}, { 'x.scss': css }), ['raw-color border', 'raw-color boxShadow', 'raw-color color']);
  assert.deepEqual(found({}, { 'styles/theme.css': css, 'x.min.css': css }), []);
  assert.deepEqual(found({ 'x.css': '.a { color: #eee }\n' }, { 'x.css': '\n.b {}\n.a { color: #eee }\n' }), []);
  assert.deepEqual(found({}, { 'x.tsx': "const A = styled.a`\n  color: ${(p) => (p.on ? '#111' : p.theme.text)};\n  border: 1px solid ${line};\n  background: #222;\n`;\nconst B = css({ color: '#333' });\n" }), ['raw-color color', 'raw-color background', 'raw-color color']);
  assert.deepEqual(found({}, { 'x.css': '.a { color: red' }), ['unreadable-file ']);
});
test('template shapes that are not plain CSS still parse', () => {
  const t = 'const ring = css`2px solid ${line}`;\nconst A = styled.a`\n  color: ${c};\n  // a note\n  ${(p) =>\n    p.on &&\n    css`flex: 1;`}\n  &: ${hover},\n  &:focus {\n    color: #111;\n  }\n`;\n';
  assert.deepEqual(scan({ cwd: repo({}, { 'x.tsx': t }), base: 'main' }).candidates.map((c) => `${c.rule}:${c.line}`), ['raw-color:10']);
});
test('a class or styled button that fades but still presses', () => {
  const x = (body) => ({ 'x.module.css': '.on { opacity: 1 }\n.dim { opacity: 0.4 }\n.btn:hover { opacity: 0.4 }\n', 'x.tsx': `import s from './x.module.css';\nexport const X = ({ ok }) => ${body};\n` });
  for (const cls of ['ok ? s.on : s.dim', 'clsx(s.btn, !ok && s.dim)', 'clsx({ [s.dim]: !ok })', '`${s.btn} ${ok ? s.on : s.dim}`']) assert.deepEqual(found({}, x(`<button onClick={go} className={${cls}} />`)), ['look-only-disabled X.button'], cls);
  assert.deepEqual(found({}, x('<button onClick={go} className={ok ? s.on : s.btn} />')), []);
  assert.deepEqual(found({}, x('<button onClick={go} disabled={!ok} className={ok ? s.on : s.dim} />')), []);
  assert.deepEqual(found({}, { 'y.tsx': 'const SendButton = styled.button`opacity: ${(p) => (p.$off ? 0.4 : 1)};`;\nexport const Y = () => <SendButton $off={off} onClick={go} />;\n' }), ['look-only-disabled Y.SendButton']);
});
test('a prop added in a types file alone', () => {
  const b = { 'types.ts': 'export interface P { title: string }\n', 'card.tsx': "import type { P } from './types';\nexport const Card = ({ title }: P) => <a>{title}</a>;\n", 'a.tsx': use(''), 'b.tsx': use('') };
  assert.deepEqual(found(b, { 'types.ts': 'export interface P { title: string; badge?: string }\n', 'a.tsx': use('badge="1"') }), ['single-caller-prop Card.badge']);
});
const modules = fileURLToPath(new URL('../node_modules', import.meta.url));
const linted = async (before, change, options = { eslint: true }) => {
  const dir = repo({ '.gitignore': 'node_modules\n', 'package.json': '{}', ...before }, change);
  fs.symlinkSync(modules, path.join(dir, 'node_modules'), 'junction');
  return { dir, ...(await review({ cwd: dir, base: 'main', ...options })) };
};
const HOOKS = "import hooks from 'eslint-plugin-react-hooks';\nexport default [{ files: ['**/*.jsx'], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } }, plugins: { 'react-hooks': hooks }, rules: { 'react-hooks/exhaustive-deps': 'warn', 'no-undef': 'error' } }];\n";
const effect = (name, note = '') => `export const ${name} = ({ id }) => {\n  useEffect(() => { go(id); ${note}\n  }, []);\n  return null;\n};\n`;
test('--eslint asks about new React messages and new disable comments, with the project config', async () => {
  const b = { 'eslint.config.mjs': HOOKS, 'a.jsx': effect('A') };
  const rules = async (text) => (await linted(b, { 'a.jsx': text })).candidates.filter((c) => c.rule !== 'changed-effect').map((c) => `${c.rule}:${c.line} ${/silenced/.test(c.text)}`);
  assert.deepEqual(await rules(`\n\n${effect('A')}`), [], 'an old message that moved');
  assert.deepEqual(await rules(effect('A') + effect('B')), ['react-hooks/exhaustive-deps:8 false']);
  assert.deepEqual(await rules(effect('A') + effect('B', '// eslint-disable-next-line react-hooks/exhaustive-deps')), ['react-hooks/exhaustive-deps:8 true']);
});
test('--eslint says when it cannot help instead of passing quietly', async () => {
  // No JSX in the parser options, so ESLint cannot read the file, before or after.
  const unread = await linted({ 'eslint.config.mjs': "export default [{ files: ['**/*.jsx'] }];\n", 'a.jsx': 'export const A = () => <a />;\n' }, { 'a.jsx': 'export const A = () => <b />;\n' });
  assert.deepEqual(unread.candidates.map((c) => c.rule), ['unchecked-by-linter']);
  const { notes } = await linted({ 'eslint.config.mjs': 'export default [{ files: ["**/*.jsx"], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } }];\n' }, { 'a.jsx': effect('A') });
  assert.match(notes[0], /no React rules/);
  const dir = repo({}, { 'a.jsx': effect('A') });
  await assert.rejects(review({ cwd: dir, base: 'main', eslint: true }), /needs ESLint installed/);
  await assert.rejects(review({ cwd: dir, base: 'main', reactDoctor: true }), /needs react-doctor installed/);
});
test('verify keeps using the linters the answers were made with', async () => {
  const { dir } = await linted({ 'eslint.config.mjs': HOOKS }, { 'a.jsx': effect('A') });
  const cli = (...a) => spawnSync(process.execPath, [BIN, ...a, '--base', 'main'], { cwd: dir, encoding: 'utf8' });
  assert.equal(cli('init', 'a.json', '--eslint').status, 0);
  assert.match(cli('verify', 'a.json').stderr, /react-hooks\/exhaustive-deps: verdict must be/);
});
test('react-doctor: package paths, skipped files and a missing comparison', async () => {
  const go = (report) => {
    // Stands in for the real CLI, with the report shape of react-doctor 0.9.23.
    const bin = `const r = ${JSON.stringify(report)}; for (const p of r.projects ?? []) p.directory = require('node:path').resolve(p.directory); console.log(JSON.stringify(r));`;
    const dir = repo({ '.gitignore': 'node_modules\n', 'package.json': '{}', 'node_modules/react-doctor/package.json': '{"exports":{".":"./b.js"},"bin":{"react-doctor":"b.js"}}', 'node_modules/react-doctor/b.js': bin }, { 'pkg/a.jsx': effect('A') });
    return review({ cwd: dir, base: 'main', reactDoctor: true }).then((r) => r.candidates.filter((c) => c.rule !== 'changed-effect').map((c) => `${c.rule} ${c.file}:${c.line}`));
  };
  const d = (filePath) => ({ filePath, plugin: 'react-doctor', rule: 'no-fetch-in-effect', message: 'm', line: 2 });
  const project = (extra) => ({ directory: 'pkg', complete: true, skippedChecks: [], diagnostics: [], ...extra });
  assert.deepEqual(await go({ ok: true, diff: {}, projects: [project({ diagnostics: [d('a.jsx'), d('old.jsx')] })] }), ['react-doctor/no-fetch-in-effect pkg/a.jsx:2']);
  assert.deepEqual(await go({ ok: true, diff: {}, projects: [project({ skippedCheckReasons: { 'lint:partial': 'a.jsx timed out' } })] }), ['unchecked-by-linter pkg/package.json:1']);
  await assert.rejects(go({ ok: true, diff: null, projects: [project()] }), /could not compare/);
  await assert.rejects(go({ ok: false, error: { message: 'boom' } }), /boom/);
});
test('a prop that swaps out a part, but not a list renderer', () => {
  assert.deepEqual(found({ 'card.tsx': card() }, { 'card.tsx': card('renderFooter?: () => void; customHeader?: object; renderItem?: () => void; renderHiddenItem?: () => void; customer?: string') }), ['escape-hatch-prop Card.customHeader', 'escape-hatch-prop Card.renderFooter']);
});
test('a file with a syntax error has to be answered for, and tests are skipped', () => {
  assert.deepEqual(found({}, { 'x.tsx': 'export const X = () => <div', 'y.test.tsx': 'const a = <A color="#fff" />;' }), ['unreadable-file ']);
});
test('verify fails until every candidate has a verdict and a reason, and again once the code changes', () => {
  const dir = repo({ 'x.tsx': 'export const X = () => <A />;\n' }, { 'x.tsx': 'export const X = () => <A color="#fff" />;\n' });
  const cli = (...a) => spawnSync(process.execPath, [BIN, ...a, '--base', 'main'], { cwd: dir, encoding: 'utf8' });
  assert.equal(cli('verify', 'a.json').status, 2);
  assert.equal(cli('init', 'a.json').status, 0);
  assert.match(fs.readFileSync(path.join(dir, 'a.json'), 'utf8'), /"issue when": "a token/);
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
test('--eslint brings in what @shadcn/lint says about restyling and palette colors, without asking twice', async () => {
  const config = "import { plugin as shadcn } from '@shadcn/lint';\nexport default [{ files: ['**/*.jsx'], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } }, plugins: { shadcn }, rules: { 'shadcn/no-restyle': ['error', { allow: ['layout'] }], 'shadcn/no-raw-colors': 'error', 'shadcn/no-arbitrary-values': 'error' } }];\n";
  const files = {
    'eslint.config.mjs': config,
    'components.json': '{ "tailwind": { "css": "app.css" }, "aliases": { "components": "./components", "ui": "./components/ui" } }',
    'app.css': '@import "tailwindcss";\n@theme { --color-primary: #123; }\n',
    'components/ui/button.jsx': 'export const Button = ({ className }) => <button className={className} />;\n',
  };
  const page = (cls, color = '') => `import { Button } from './components/ui/button';\nexport const A = () => (\n  <main>\n    <Button className="${cls}" />\n    <p className="${color}" />\n  </main>\n);\n`;
  const { candidates } = await linted({ ...files, 'a.jsx': page('mt-4') }, { 'a.jsx': page('mt-4 p-[13px]', 'text-green-500 bg-[#123456]') });
  // no-arbitrary-values is on too, but the project's own lint run handles it.
  assert.deepEqual(candidates.map((c) => `${c.rule}:${c.line}`).sort(), ['raw-color:5', 'shadcn/no-raw-colors:5', 'shadcn/no-restyle:4']);
});
test('a caller that overrides a look the shared component sets, in StyleSheet too', () => {
  const button = `import { Pressable, StyleSheet } from 'react-native';\nexport const Button = ({ style, onPress }) => <Pressable onPress={onPress} style={[s.root, style]} />;\nconst s = StyleSheet.create({ root: { paddingHorizontal: 16, backgroundColor: theme.primary } });\n`;
  const page = (style, name = 'Button') => `import { ${name} } from './button';\nconst s = StyleSheet.create({ save: { ${style} } });\nexport const Page = () => <${name} style={s.save} />;\n`;
  const b = { 'button.tsx': button, 'a.tsx': page(''), 'b.tsx': page('') };
  const hit = ['overridden-style Button'];
  assert.deepEqual(found(b, { 'a.tsx': page('paddingHorizontal: 4') }), hit);
  assert.deepEqual(found(b, { 'a.tsx': page('paddingLeft: 4') }), hit);
  // React Native keeps the narrower paddingHorizontal: 16, so this changes nothing the component set.
  assert.deepEqual(found(b, { 'a.tsx': page('padding: 4') }), []);
  const both = (extra) => ({ ...b, 'button.tsx': button.replace('paddingHorizontal: 16', `padding: 8${extra}`) });
  assert.deepEqual(found(both(', paddingHorizontal: 16'), { 'a.tsx': page('padding: 4') }), hit, 'top and bottom change');
  // On the web the later one wins.
  assert.deepEqual(found({ ...b, 'button.tsx': 'export const Button = ({ style }) => <button style={{ paddingInline: 16, ...style }} />;\n' }, { 'a.tsx': page('padding: 4') }), hit);
  // The component has the last word.
  assert.deepEqual(found({ ...b, 'button.tsx': button.replace('[s.root, style]', '[style, s.root]') }, { 'a.tsx': page('paddingHorizontal: 4') }), []);
  assert.deepEqual(found(b, { 'a.tsx': page('background: x') }), hit);
  // Placing it, or a look the component leaves open, is the caller's business.
  assert.deepEqual(found(b, { 'a.tsx': page('marginTop: 8, width: 100, paddingTop: 4, borderRadius: 4') }), []);
  assert.deepEqual(found({ ...b, 'a.tsx': page('paddingLeft: 4') }, { 'a.tsx': page('paddingLeft: 4, marginTop: 8') }), []);
  // The style goes to an inner part, or the component is used once.
  assert.deepEqual(found({ ...b, 'button.tsx': button.replace('[s.root, style]', 's.root') }, { 'a.tsx': page('paddingLeft: 4') }), []);
  assert.deepEqual(found({ 'button.tsx': button, 'a.tsx': page('') }, { 'a.tsx': page('paddingLeft: 4') }), []);
  // Styles made from a theme, in the usual ways.
  for (const make of ['makeStyleSheet((theme) => ({ BODY }))', '(theme) => StyleSheet.create({ BODY })', '(theme) => { return { BODY }; }']) {
    const themed = `const getStyles = ${make.replace('BODY', 'root: { padding: 16 }')};\nexport const Button = ({ style, theme }) => { const s = getStyles(theme); return <Pressable style={[s.root, style]} />; };\n`;
    assert.deepEqual(found({ ...b, 'button.tsx': themed }, { 'a.tsx': page('padding: 4') }), hit, make);
  }
  const styled = "import styled from 'styled-components';\nexport const Button = styled.button`\n  padding: 8px;\n`;\n";
  assert.deepEqual(found({ ...b, 'button.tsx': styled }, { 'a.tsx': page('paddingLeft: 4') }), hit);
});
test('an effect whose code changed, wherever in it', () => {
  const page = (body, deps = '[id]', hook = 'useEffect') => ({ 'a.tsx': `export const A = ({ id, ok }) => {\n  ${hook}(() => {\n${body}\n  }${deps && `, ${deps}`});\n  return <B />;\n};\n` });
  const sub = "    const s = on('x', id);\n    return () => s.remove();";
  const hit = ['changed-effect A'];
  assert.deepEqual(found({}, page(sub)), hit, 'new');
  assert.deepEqual(found(page(sub), page(sub, '[id, ok]')), hit, 'dependencies');
  assert.deepEqual(found(page(sub), page("    const s = on('x', id);")), hit, 'cleanup removed');
  assert.deepEqual(found(page(sub), page(sub.replace('id', 'ok'))), hit, 'body');
  assert.deepEqual(found(page(sub), page(sub, '')), hit, 'no list');
  assert.deepEqual(found({}, page(sub, '[]', 'React.useLayoutEffect')), hit);
  assert.equal(scan({ cwd: repo({}, page(sub, 'list')), base: 'main' }).candidates[0].text, 'useEffect, deps list');
  assert.deepEqual(found({}, page(sub, '[]', 'useAppFocusEffect')), hit, 'a wrapper');
  // Not a change to an effect.
  const same = page('    /** Why. */\n    const s = on(\n      "x", // the topic\n      id,\n    )\n    return () => s.remove()', '[\n    id,\n  ]')['a.tsx'];
  assert.deepEqual(found(page(sub), { 'a.tsx': `\n\n${same.replaceAll('A =', 'Renamed =')}` }), [], 'layout, comments, name');
  assert.deepEqual(found(page(sub), { 'a.tsx': 'export const A = () => <B />;\n' }), [], 'removed');
  assert.deepEqual(found(page(sub), { 'a.tsx': page(sub)['a.tsx'].replace('<B />', '<B x />') }), [], 'code around it');
  assert.deepEqual(found({}, page('go();', '', 'useEffectEvent')), []);
  // The body is inside useCallback, or declared above.
  const focus = (n) => ({ 'use-a.ts': `export function useA(id) {\n  useFocusEffect(useCallback(() => go(${n}), [id]));\n}\n` });
  assert.deepEqual(found(focus(1), focus(2)), ['changed-effect useA']);
  const named = (n) => ({ 'use-a.ts': `export function useA(id) {\n  const load = useCallback(() => go(${n}), [id]);\n  useFocusEffect(load);\n}\n` });
  assert.deepEqual(found(named(1), named(2)), ['changed-effect useA']);
  // An answer holds until that effect changes again.
  const ids = (files) => scan({ cwd: repo({}, files), base: 'main' }).candidates.map((c) => c.id);
  assert.deepEqual(ids(page(sub)), ids({ 'a.tsx': `// moved\n${page(sub)['a.tsx']}` }));
  assert.notDeepEqual(ids(page(sub)), ids(page('    on(id);')));
  const [c] = scan({ cwd: repo({}, page(sub, '[user?.id, ok]')), base: 'main' }).candidates;
  assert.equal(c.text, 'useEffect, deps [user?.id, ok]');
});
