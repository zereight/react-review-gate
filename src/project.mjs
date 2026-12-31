import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { isSheet, readSheet } from './styles.mjs';

export const unwrap = (node) => {
  while (
    node &&
    (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node))
  )
    node = node.expression;
  return node;
};
export const calleeName = (call) => {
  const callee = unwrap(call.expression);
  return ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : '';
};
export const nameOf = (node) => (node && (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) ? node.text : null);
export const isFunction = (node) =>
  Boolean(node) && (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node));

const hasModifier = (node, kind) => Boolean(node.modifiers?.some((m) => m.kind === kind));

/** lazy(() => import('./card')) and lazy(() => import('./cards').then((m) => ({ default: m.Card }))) are imports too. */
function lazyImport(value) {
  if (!ts.isCallExpression(value) || !/^(?:lazy|dynamic|loadable)$/.test(calleeName(value))) return null;
  const load = unwrap(value.arguments[0]);
  let call = load && isFunction(load) && !ts.isBlock(load.body) ? unwrap(load.body) : null;
  let name = 'default';
  if (call && ts.isCallExpression(call) && calleeName(call) === 'then' && ts.isPropertyAccessExpression(call.expression)) {
    name = /(?:default\s*:\s*\w+|=>\s*\w+)\.(\w+)/.exec(call.arguments[0]?.getText() ?? '')?.[1];
    call = unwrap(call.expression.expression);
  }
  const from = call && ts.isCallExpression(call) && call.expression.kind === ts.SyntaxKind.ImportKeyword && call.arguments[0];
  return name && from && ts.isStringLiteralLike(from) ? { from: from.text, name } : null;
}

/** One file's syntax tree, with the names a cross-file lookup needs. */
export function readModule(file, text) {
  const kind = /\.[cm]?ts$/.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.TSX;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const mod = {
    file,
    source,
    broken: source.parseDiagnostics?.[0] ?? null,
    imports: new Map(), // local name -> { from, name }
    exports: new Map(), // exported name -> { local } | { from, name }
    stars: [],
    sheets: [], // import './card.css'
    values: new Map(), // local name -> function, class or initializer
    declared: new Map(), // local name -> variable declaration, for its type
    types: new Map(),
    members: new Map(), // "Card.Header" -> expression
    tags: [],
  };

  const addMembers = (owner, object) => {
    if (!ts.isObjectLiteralExpression(object)) return;
    for (const p of object.properties) {
      if (ts.isShorthandPropertyAssignment(p)) mod.members.set(`${owner}.${p.name.text}`, p.name);
      else if (ts.isPropertyAssignment(p) && nameOf(p.name)) mod.members.set(`${owner}.${nameOf(p.name)}`, p.initializer);
    }
  };

  for (const st of source.statements) {
    const exported = hasModifier(st, ts.SyntaxKind.ExportKeyword);
    const isDefault = hasModifier(st, ts.SyntaxKind.DefaultKeyword);
    if (ts.isImportDeclaration(st) && !st.importClause) {
      if (isSheet(st.moduleSpecifier.text)) mod.sheets.push(st.moduleSpecifier.text);
    } else if (ts.isImportDeclaration(st)) {
      const from = st.moduleSpecifier.text;
      if (st.importClause.name) mod.imports.set(st.importClause.name.text, { from, name: 'default' });
      const named = st.importClause.namedBindings;
      if (named && ts.isNamespaceImport(named)) mod.imports.set(named.name.text, { from, name: '*' });
      else for (const el of named?.elements ?? []) mod.imports.set(el.name.text, { from, name: (el.propertyName ?? el.name).text });
    } else if (ts.isExportDeclaration(st)) {
      const from = st.moduleSpecifier?.text;
      if (!st.exportClause) mod.stars.push(from);
      else if (ts.isNamespaceExport(st.exportClause)) mod.exports.set(st.exportClause.name.text, { from, name: '*' });
      else
        for (const el of st.exportClause.elements) {
          const name = (el.propertyName ?? el.name).text;
          mod.exports.set(el.name.text, from ? { from, name } : { local: name });
        }
    } else if (ts.isExportAssignment(st)) {
      const value = unwrap(st.expression);
      if (ts.isIdentifier(value)) mod.exports.set('default', { local: value.text });
      else {
        mod.values.set('default', value);
        mod.exports.set('default', { local: 'default' });
      }
    } else if (ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) {
      const local = st.name?.text ?? 'default';
      if (ts.isClassDeclaration(st) || st.body) mod.values.set(local, st);
      if (exported) mod.exports.set(isDefault ? 'default' : local, { local });
    } else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name)) continue;
        const local = d.name.text;
        mod.declared.set(local, d);
        const value = unwrap(d.initializer);
        if (value) {
          mod.values.set(local, value);
          const lazy = lazyImport(value);
          if (lazy) mod.imports.set(local, lazy);
          addMembers(local, value);
          if (ts.isCallExpression(value) && calleeName(value) === 'assign' && value.arguments[1]) addMembers(local, unwrap(value.arguments[1]));
        }
        if (exported) mod.exports.set(local, { local });
      }
    } else if (ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) {
      mod.types.set(st.name.text, st);
      if (exported) mod.exports.set(st.name.text, { local: st.name.text });
    } else if (ts.isExpressionStatement(st) && ts.isBinaryExpression(st.expression)) {
      const { left, right, operatorToken } = st.expression;
      if (operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(left) && ts.isIdentifier(left.expression))
        mod.members.set(`${left.expression.text}.${left.name.text}`, right);
    }
  }

  const visit = (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) mod.tags.push(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return mod;
}

export const lineOf = (mod, node) => mod.source.getLineAndCharacterOfPosition(node.getStart(mod.source)).line + 1;

export const EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs', '.native.tsx', '.ios.tsx', '.android.tsx', '.web.tsx', '.native.ts', '.ios.ts'];
const CONDITIONS = ['source', 'react-native', 'import', 'module', 'default', 'require', 'browser', 'node', 'types'];

const packageName = (spec) => spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');

/** Follows imports to the file and name that define a component. */
export class Project {
  constructor(root, files) {
    this.root = root;
    this.files = files;
    this.known = new Set(files);
    this.modules = new Map();
    this.stylesheets = new Map();
    this.resolved = new Map();
    this.configs = new Map();
    this.packages = new Map();
    this.dependencies = new Set();
    for (const file of files) {
      if (path.posix.basename(file) !== 'package.json') continue;
      try {
        const json = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
        for (const kind of ['dependencies', 'devDependencies', 'peerDependencies']) for (const name of Object.keys(json[kind] ?? {})) this.dependencies.add(name);
        if (json.name) this.packages.set(json.name, { dir: path.posix.dirname(file), json });
      } catch {
        // A package.json that cannot be read only means its imports stay unresolved.
      }
    }
  }

  module(file) {
    if (!this.modules.has(file)) {
      let mod = null;
      try {
        mod = readModule(file, fs.readFileSync(path.join(this.root, file), 'utf8'));
      } catch {
        // Deleted, or a dangling link.
      }
      this.modules.set(file, mod);
    }
    return this.modules.get(file);
  }

  sheet(file) {
    if (!this.stylesheets.has(file)) this.stylesheets.set(file, readSheet(fs.readFileSync(path.join(this.root, file), 'utf8')));
    return this.stylesheets.get(file);
  }

  /** TypeScript does not resolve stylesheets, so tsconfig paths are applied here. */
  aliased(spec, dir) {
    const { paths = {}, pathsBasePath, baseUrl } = this.options(dir);
    const from = baseUrl ?? pathsBasePath;
    if (!from) return null;
    const targets = Object.entries(paths).flatMap(([pattern, list]) => {
      const [head, tail] = pattern.split('*');
      if (tail === undefined) return pattern === spec ? list : [];
      return spec.startsWith(head) && spec.endsWith(tail) ? list.map((t) => t.replace('*', spec.slice(head.length, spec.length - tail.length))) : [];
    });
    if (baseUrl) targets.push(spec);
    return targets.map((t) => path.relative(this.root, path.resolve(from, t)).split(path.sep).join('/')).find((f) => this.known.has(f)) ?? null;
  }

  probe(target) {
    const file = path.posix.normalize(target);
    const bare = file.replace(/\.[cm]?jsx?$/, '');
    const tries = [file, ...EXTENSIONS.map((e) => file + e), ...EXTENSIONS.map((e) => bare + e), ...EXTENSIONS.map((e) => `${file}/index${e}`)];
    return tries.find((t) => this.known.has(t)) ?? null;
  }

  workspaceFile(spec) {
    const name = packageName(spec);
    const pkg = this.packages.get(name);
    if (!pkg) return undefined;
    const sub = spec.slice(name.length + 1);
    const pick = (value) => {
      if (typeof value === 'string') return [value];
      if (Array.isArray(value)) return value.flatMap(pick);
      if (value && typeof value === 'object') return CONDITIONS.flatMap((c) => pick(value[c]));
      return [];
    };
    const { exports: map, main, source } = pkg.json;
    const targets = [];
    if (map && typeof map === 'object' && Object.keys(map).some((k) => k.startsWith('.'))) {
      const key = sub ? `./${sub}` : '.';
      targets.push(...pick(map[key]));
      for (const [pattern, value] of Object.entries(map)) {
        const [head, tail] = pattern.split('*');
        if (tail === undefined || !key.startsWith(head) || !key.endsWith(tail)) continue;
        const middle = key.slice(head.length, key.length - tail.length);
        targets.push(...pick(value).map((v) => v.replaceAll('*', middle)));
      }
    } else if (!sub) targets.push(...pick(map));
    if (sub) targets.push(sub, `src/${sub}`);
    else targets.push(...pick([source, main]), 'src/index', 'index');
    for (const t of targets) {
      const hit = this.probe(path.posix.join(pkg.dir, t));
      if (hit) return hit;
    }
    return null;
  }

  options(dir) {
    if (!this.configs.has(dir)) {
      const local = ['tsconfig.json', 'jsconfig.json'].map((n) => path.posix.join(dir, n)).find((f) => this.known.has(f));
      let options = null;
      if (local) {
        const abs = path.join(this.root, local);
        const host = { ...ts.sys, readDirectory: () => [] };
        const { config } = ts.readConfigFile(abs, ts.sys.readFile);
        options = ts.parseJsonConfigFileContent(config ?? {}, host, path.dirname(abs)).options;
      } else if (dir !== '.') options = this.options(path.posix.dirname(dir));
      this.configs.set(dir, {
        ...options,
        allowJs: true,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        moduleSuffixes: options?.moduleSuffixes ?? ['', '.native', '.ios', '.android', '.web'],
      });
    }
    return this.configs.get(dir);
  }

  /** A file in the repo, 'external' for a dependency, or null when it cannot be told. */
  resolve(spec, from) {
    const dir = path.posix.dirname(from);
    const key = `${dir}\0${spec}`;
    if (this.resolved.has(key)) return this.resolved.get(key);
    let hit = spec.startsWith('.') ? this.probe(path.posix.join(dir, spec)) : this.workspaceFile(spec);
    if (!hit && isSheet(spec)) hit = this.aliased(spec, dir);
    if (!hit) {
      const found = ts.resolveModuleName(spec, path.join(this.root, from), this.options(dir), ts.sys).resolvedModule;
      if (found) {
        const rel = path.relative(this.root, found.resolvedFileName).split(path.sep).join('/');
        hit = this.known.has(rel) ? rel : hit === null ? null : 'external';
      } else {
        // Works without node_modules: a declared dependency that is not in this repo is external.
        const name = packageName(spec);
        hit = this.dependencies.has(name) && !this.packages.has(name) ? 'external' : null;
      }
    }
    this.resolved.set(key, hit);
    return hit;
  }

  findExport(file, name, seen = new Set()) {
    const key = `${file}#${name}`;
    if (seen.has(key)) return null;
    seen.add(key);
    if (name === '*') return { file, namespace: true };
    const mod = this.module(file);
    if (!mod) return null;
    const direct = mod.exports.get(name);
    if (direct?.from) return this.follow(direct, file, seen);
    if (direct) return this.findLocal(file, direct.local, seen);
    if (name === 'default') return null;
    for (const from of mod.stars) {
      const hit = this.follow({ from, name }, file, seen);
      if (hit && !hit.external) return hit;
    }
    return null;
  }

  follow({ from, name }, file, seen) {
    const target = this.resolve(from, file);
    if (target === 'external') return { external: true };
    return target ? this.findExport(target, name, seen) : null;
  }

  /** The definition behind a local name, through imports, re-exports, aliases and memo(). */
  findLocal(file, local, seen = new Set()) {
    const mod = this.module(file);
    if (!mod) return null;
    const imported = mod.imports.get(local);
    if (imported) return this.follow(imported, file, seen);
    if (!mod.values.has(local) && !mod.types.has(local)) return null;
    const inner = aliasOf(mod.values.get(local));
    if (inner && inner !== local) {
      const hit = this.findLocal(file, inner, seen);
      if (hit) return hit;
    }
    return { file, local };
  }

  findTag(file, tagName) {
    if (ts.isIdentifier(tagName)) return this.findLocal(file, tagName.text);
    if (!ts.isPropertyAccessExpression(tagName) || !ts.isIdentifier(tagName.expression)) return null;
    const owner = this.findLocal(file, tagName.expression.text);
    const member = tagName.name.text;
    if (!owner || owner.external) return owner;
    if (owner.namespace) return this.findExport(owner.file, member);
    // The object may live behind an alias, so look at every name in the defining file.
    const mod = this.module(owner.file);
    const names = [owner.local, ...[...mod.values].filter(([, v]) => aliasOf(v) === owner.local).map(([n]) => n)];
    const value = names.map((n) => mod.members.get(`${n}.${member}`)).find(Boolean);
    return value && ts.isIdentifier(unwrap(value)) ? this.findLocal(owner.file, unwrap(value).text) : null;
  }

  /** Every place each component is rendered: "file#name" -> [{ file, line, props, spread }]. */
  usages(skip) {
    const found = new Map();
    const unresolved = new Map(); // written name -> places
    for (const file of this.files) {
      if (!/\.[jt]sx?$/.test(file) || skip(file)) continue;
      const mod = this.module(file);
      for (const tag of mod?.tags ?? []) {
        if (ts.isIdentifier(tag.tagName) && /^[a-z]/.test(tag.tagName.text)) continue;
        const props = new Set();
        let spread = false;
        for (const a of tag.attributes.properties) {
          if (ts.isJsxSpreadAttribute(a)) spread = true;
          else props.add(a.name.getText(mod.source));
        }
        const place = { file, line: lineOf(mod, tag), props, spread };
        const hit = this.findTag(file, tag.tagName);
        if (hit?.external || hit?.namespace) continue;
        const text = tag.tagName.getText(mod.source);
        const imported = mod.imports.get(text);
        if (!hit && !imported) continue; // a local variable, not this component
        const [map, key] = hit ? [found, `${hit.file}#${hit.local}`] : [unresolved, imported.name === 'default' ? text : imported.name];
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(place);
      }
    }
    return { found, unresolved };
  }
}

/** `memo(Card)`, `Object.assign(Card, {...})` and `const X = Card` all name Card. */
export function aliasOf(value) {
  value = unwrap(value);
  if (!value) return null;
  if (ts.isIdentifier(value)) return value.text;
  if (ts.isCallExpression(value) && /^(?:memo|forwardRef|assign|observer)$/.test(calleeName(value)) && value.arguments[0]) return aliasOf(value.arguments[0]);
  return null;
}
