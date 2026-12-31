import ts from 'typescript';
import { camel, colorsIn, isSheet, isStyled, readTemplate } from './styles.mjs';
import { aliasOf, calleeName, isFunction, lineOf, nameOf, unwrap } from './project.mjs';

const TOKEN = {
  issue: 'a token with that meaning exists. Name the token and its file',
  ok: 'no token matches, or the color is not themed: a shadow, a scrim over a photo, a brand logo',
};
const RESTYLE = {
  issue: 'an existing variant or size gives that look, or the override undoes the design. Name the variant; suggest a new one only if other callers need it',
  ok: 'the component is unstyled by design, or the style only places it (margin, width, grid position)',
};

/** What to ask about each rule, and what decides the answer. Written into the answer file. */
export const RULES = {
  'single-caller-prop': {
    question: 'Only one call site passes this new prop. Could that caller pass children instead?',
    issue: 'the prop inserts or rearranges content for that one caller. Fix: children or an existing slot',
    ok: 'it is data or behavior the component owns, or more callers are coming in this change',
  },
  'inner-style-prop': {
    question: 'This new prop lets callers style an inner part. Would a variant, a size or children do?',
    issue: "a caller's override depends on the component's internals. Fix: variant, size or children",
    ok: 'the component is a thin wrapper and forwards the prop to a library',
  },
  'escape-hatch-prop': {
    question: 'This new prop swaps out part of the component. Should the caller compose it instead?',
    issue: 'it lets one screen replace a part the component is meant to control. Fix: children for one caller. Export the parts it is built from only when callers already need different arrangements',
    ok: 'the replaced part is the reason the component exists, as in a list or a table',
  },
  'outer-margin': {
    question: 'This reusable component now sets its own outer margin. Should the parent set the spacing?',
    issue: 'callers need different spacing, or one cancels it. Fix: the parent sets gap or a wrapper',
    ok: 'every caller wants the same offset, such as an optical adjustment',
  },
  'overridden-style': { question: 'This caller changes a look the component sets for itself. Is there a variant for it, or should there be one?', ...RESTYLE },
  'raw-color': { question: 'This color is written by hand. Is there a design token for it?', ...TOKEN },
  'look-only-disabled': {
    question: 'This looks disabled in some state, but has no disabled prop. Does the press still do its normal work?',
    issue: 'the handler does its normal work in that state. This is a behavior bug, not a style note',
    ok: 'the handler returns early, the press explains why it is unavailable, or the fade means something else, such as hidden until hover',
  },
  'changed-effect': {
    question: 'This effect is new or changed. What outside system does it keep in sync, and what happens when it reruns or unmounts?',
    issue: 'it only computes state, does work that belongs to an event, leaves something running, lets a late answer win, reruns for a value created on every render, reads an old value, or only tells the parent. Name which, and the fix',
    ok: 'you can name the outside system, what the cleanup undoes or why nothing needs undoing, and why a rerun is safe',
  },
  'unchecked-by-linter': {
    question: 'The linter did not finish here. Run it again, or review these files by hand.',
    issue: 'the review by hand found a problem',
    ok: 'a second run finished, or you reviewed the files by hand and found nothing',
  },
  'unreadable-file': {
    question: 'This file has a syntax error, so it was not checked. Review it by hand.',
    issue: 'the syntax error is real, or the review by hand found a problem',
    ok: 'only this parser rejects the syntax, and you reviewed the file by hand',
  },
};

const LINTER = {
  question: 'A linter reports this as new. Is it a real problem here?',
  issue: 'the bug it describes can happen here. Say how',
  ok: 'you can name why it cannot happen. A disable comment is not a reason',
};

export function guide(rule) {
  if (/^@?shadcn.*\/no-restyle$/.test(rule)) return { ...LINTER, ...RESTYLE };
  if (/^@?shadcn.*\/no-raw-colors$/.test(rule)) return { ...LINTER, ...TOKEN };
  return RULES[rule] ?? LINTER;
}

const ROOT_STYLE = /^(?:style|className|containerStyle|containerClassName|contentContainerStyle)$/;
const INNER_STYLE = /(?:Style|Styles|ClassName|Classes)$/;
// renderItem and friends draw one entry of a list. That is not a way out of the design.
const ESCAPE_HATCH = /^(?:custom[A-Z]|render(?!\w*(?:Item|Row|Cell|Option|SectionHeader|SectionFooter)$)[A-Z]|override[A-Z])/;
const NOT_A_SLOT = /^(?:children|key|ref|.*Ref|id|testID|asChild|as|disabled|loading|variant|size|on[A-Z].*|aria-.*|accessib.*|data-.*)$/;
const MARGIN = /^margin(?:Top|Bottom|Left|Right|Horizontal|Vertical|Start|End|Block|Inline|BlockStart|BlockEnd|InlineStart|InlineEnd)?$/;
const MARGIN_CLASS = /^-?m[trblxyse]?-(?!0$|auto$)\S+$/;
const COLOR_PROP = /(?:^c|C)olor$|^(?:fill|stroke|background)$/;
const COLOR = /^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|(?:rgb|hsl|hwb|lab|lch|oklab|oklch)a?\(.+\)|black|white|red|green|blue|gray|grey|orange|yellow|purple|pink|brown|cyan|magenta)$/i;
const COLOR_CLASS = /\[(#[\da-f]{3,8}|(?:rgb|hsl|oklch)a?\([^\]]+\))\]/i;
const TOKEN_FILE = /(?:^|[/._-])(?:theme|themes|tokens?|colou?rs?|palette)(?:[/._-]|$)/i;
const PRESSABLE = /(?:^button|Button|Pressable|Touchable\w*)$/;
const PRESS_HANDLER = /^on(?:Press|LongPress|Click)$/;
const BLOCKED = /^(?:disabled|isDisabled|aria-disabled|accessibilityState|pointerEvents|inert)$/;
const DISABLED_NAME = /disabled|loading/i;
const DISABLED_CLASS = /(?:^|\s)(?:opacity-(?:\d|[1-9]\d)|cursor-not-allowed)(?:\s|$)/;
const EFFECT = /^use(?:[A-Z]\w*)?Effect$/; // useEffectEvent is not an effect
const INTERACTION = new Set(['pressed', 'isPressed', 'hovered', 'isHovered', 'focused', 'isFocused']);

const SIDES = { '': 'TBLR', Vertical: 'TB', Block: 'TB', Horizontal: 'LR', Inline: 'LR', Top: 'T', BlockStart: 'T', Bottom: 'B', BlockEnd: 'B', Left: 'L', Start: 'L', InlineStart: 'L', Right: 'R', End: 'R', InlineEnd: 'R' };

/** What a style property decides about the look, so that `padding` meets `paddingTop`. Layout gives []. */
function looks(prop) {
  if (prop.startsWith('padding')) return [...(SIDES[prop.slice(7)] ?? '')].map((side) => `padding${side}`);
  if (/^border.*Radius$/.test(prop)) return ['radius'];
  if (/^border.*Color$/.test(prop)) return ['borderColor'];
  if (/^border.*Width$/.test(prop)) return ['borderWidth'];
  if (/^background(?:Color)?$/.test(prop)) return ['background'];
  return /^(?:color|tintColor|font(?:Size|Weight|Family|Style)|lineHeight|letterSpacing|textTransform)$/.test(prop) ? [prop] : [];
}

/** How few sides a property names. React Native lets the narrower one win, whichever comes last. */
const narrowness = (prop) => {
  if (/^border(?:Radius|Color|Width)?$|^padding$/.test(prop)) return 0;
  return /^padding(?:Vertical|Horizontal|Block|Inline)$/.test(prop) ? 1 : 2;
};

const squash = (text) => text.replace(/\s+/g, ' ').trim();

function identifiers(node) {
  const names = [];
  const visit = (n) => {
    if (ts.isIdentifier(n)) names.push(n.text);
    ts.forEachChild(n, visit);
  };
  visit(node);
  return names;
}

/** Local `const` initializers by name. A name declared twice is left out rather than guessed. */
function constants(mod) {
  if (mod.constants) return mod.constants;
  const map = new Map();
  const visit = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer)
      map.set(n.name.text, map.has(n.name.text) ? null : unwrap(n.initializer));
    ts.forEachChild(n, visit);
  };
  visit(mod.source);
  return (mod.constants = map);
}

const returned = (fn) => {
  if (!ts.isBlock(fn.body)) return [fn.body];
  const out = [];
  const visit = (n) => {
    if (isFunction(n) || ts.isClassLike(n) || ts.isMethodDeclaration(n)) return;
    if (ts.isReturnStatement(n) && n.expression) out.push(n.expression);
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(fn.body, visit);
  return out;
};

/** The object behind `StyleSheet.create({...})`, or behind `getStyles(theme)` when getStyles is in this file. */
function sheetObject(mod, value, depth = 0) {
  const node = unwrap(value);
  if (!node || depth > 6) return null;
  if (ts.isObjectLiteralExpression(node)) return node;
  const go = (n) => sheetObject(mod, n, depth + 1);
  if (isFunction(node)) return returned(node).map(go).find(Boolean) ?? null;
  if (!ts.isCallExpression(node)) return null;
  const maker = ts.isIdentifier(node.expression) && (constants(mod).get(node.expression.text) ?? mod.values.get(node.expression.text));
  const arg = unwrap(node.arguments[0]);
  return (arg && (ts.isObjectLiteralExpression(arg) || isFunction(arg)) && go(arg)) || (maker && go(maker)) || null;
}

/** The values an expression can take, each with the conditions that lead to it. */
function outcomes(mod, expr, when = [], depth = 0) {
  const node = unwrap(expr);
  if (!node || depth > 12) return [];
  const go = (n, extra) => outcomes(mod, n, extra ? [...when, extra] : when, depth + 1);
  if (ts.isJsxExpression(node)) return go(node.expression);
  if (ts.isConditionalExpression(node)) return [...go(node.whenTrue, node.condition), ...go(node.whenFalse, node.condition)];
  if (ts.isBinaryExpression(node)) {
    const op = node.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return go(node.right, node.left);
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.PlusToken) return [...go(node.left), ...go(node.right)];
  }
  if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap((e) => go(e));
  if (ts.isTemplateExpression(node))
    return [{ node, when, text: [node.head, ...node.templateSpans.map((s) => s.literal)].map((p) => p.text).join(' ') }, ...node.templateSpans.flatMap((s) => go(s.expression))];
  if (isStyled(node)) return [{ node, when }];
  if (isFunction(node)) return returned(node).flatMap((r) => go(r));
  if (ts.isCallExpression(node) && !/^use[A-Z]/.test(calleeName(node)))
    return node.arguments.flatMap((a) => {
      const arg = unwrap(a);
      // clsx({ 'opacity-50': !valid })
      if (ts.isObjectLiteralExpression(arg) && arg.properties.some((p) => ts.isPropertyAssignment(p) && !ts.isIdentifier(p.name)))
        return arg.properties.filter(ts.isPropertyAssignment).flatMap((p) =>
          ts.isComputedPropertyName(p.name) ? go(p.name.expression, p.initializer) : [{ node: p.name, when: [...when, p.initializer], text: nameOf(p.name) ?? '' }],
        );
      return go(a);
    });
  if (ts.isIdentifier(node)) {
    const value = constants(mod).get(node.text);
    return value ? go(value) : [];
  }
  if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && ts.isIdentifier(node.expression)) {
    const from = mod.imports.get(node.expression.text)?.from;
    const cls = ts.isPropertyAccessExpression(node) ? node.name.text : nameOf(node.argumentExpression);
    if (cls && from && isSheet(from)) return [{ node, when, sheet: from, cls }];
  }
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
    const sheet = sheetObject(mod, constants(mod).get(node.expression.text));
    const entry = sheet && sheet.properties.find((p) => ts.isPropertyAssignment(p) && nameOf(p.name) === node.name.text);
    return entry ? go(entry.initializer) : [];
  }
  if (ts.isStringLiteralLike(node)) return [{ node, when, text: node.text }];
  return [{ node, when }];
}

/** Flat list of { prop, value, when, node } for style objects, spreads included. */
function styleProps(mod, expr) {
  return outcomes(mod, expr).flatMap(({ node, when }) => {
    if (!ts.isObjectLiteralExpression(node)) return [];
    return node.properties.flatMap((p) => {
      if (ts.isSpreadAssignment(p)) return styleProps(mod, p.expression).map((s) => ({ ...s, when: [...when, ...s.when] }));
      if (!ts.isPropertyAssignment(p) || !nameOf(p.name)) return [];
      // `theme.gap` cannot be followed, but the property is still set.
      const values = outcomes(mod, p.initializer, when);
      return (values.length ? values : [{ node: p.initializer, when }]).map((v) => ({ prop: nameOf(p.name), value: v.node, when: v.when, node: p }));
    });
  });
}

const isNoMargin = (text) => text.replace(/['"]/g, '').trim().split(/\s+/).every((v) => /^(?:-?0(?:px|r?em|%)?|auto|inherit|initial|unset)$/.test(v));

/** What a styled component or css`` sets on its own element, as { prop, text, when, line, at }. */
function styledDecls(mod, node) {
  if (!ts.isTaggedTemplateExpression(node))
    return node.arguments.flatMap((a) => styleProps(mod, a)).map((s) => ({ prop: s.prop, text: s.value.getText(), when: s.when, line: lineOf(mod, s.node), at: mod.file }));
  return readTemplate(node).decls.filter((d) => d.selectors.includes('')).flatMap((d) => {
    const base = { prop: camel(d.prop), line: d.line, at: mod.file };
    const values = d.prop === 'opacity' ? d.parts.flatMap((p) => outcomes(mod, p)) : [];
    return values.length ? values.map((v) => ({ ...base, text: v.text ?? v.node.getText(), when: v.when })) : [{ ...base, text: d.value, when: [] }];
  });
}

/** What the classes, css prop and styled definition of a tag set on it. */
function sheetDecls(mod, tag, load) {
  const attrs = attributes(tag);
  const out = [];
  const fromClass = (spec, names, when) => {
    const hit = load.sheet(mod.file, spec);
    for (const d of hit?.sheet.decls ?? [])
      if (names.some((n) => d.selectors.includes(`.${n}`))) out.push({ prop: camel(d.prop), text: d.value, when, line: d.line, at: hit.file });
  };
  for (const key of ['className', 'css'])
    for (const o of attrs.get(key) ? outcomes(mod, attrs.get(key)) : []) {
      if (o.sheet) fromClass(o.sheet, [o.cls], o.when);
      else if (o.text) for (const spec of mod.sheets) fromClass(spec, o.text.split(/\s+/).filter(Boolean), o.when);
      else if (isStyled(o.node)) out.push(...styledDecls(mod, o.node).map((d) => ({ ...d, when: [...o.when, ...d.when] })));
    }
  const { tagName } = tag;
  let def = null;
  if (ts.isIdentifier(tagName)) {
    if (mod.values.has(tagName.text)) def = { mod, value: mod.values.get(tagName.text) };
    else if (mod.imports.has(tagName.text)) def = load.value(mod.file, mod.imports.get(tagName.text));
  } else if (ts.isPropertyAccessExpression(tagName) && ts.isIdentifier(tagName.expression)) {
    const from = mod.imports.get(tagName.expression.text);
    if (from?.name === '*') def = load.value(mod.file, { from: from.from, name: tagName.name.text });
  }
  if (def && isStyled(def.value)) out.push(...styledDecls(def.mod, def.value));
  return out;
}

const attributes = (tag) => {
  const map = new Map();
  for (const a of tag.attributes.properties) if (ts.isJsxAttribute(a)) map.set(a.name.getText(), a.initializer);
  return map;
};

function componentFunction(value) {
  value = unwrap(value);
  if (isFunction(value)) return value;
  if (isStyled(value)) return null;
  if (value && ts.isClassLike(value)) return value.members.find((m) => ts.isMethodDeclaration(m) && nameOf(m.name) === 'render' && m.body) ?? null;
  if (value && ts.isCallExpression(value)) for (const a of value.arguments) {
    const fn = componentFunction(a);
    if (fn) return fn;
  }
  return null;
}

function rootTags(expr) {
  const node = unwrap(expr);
  if (!node) return [];
  if (ts.isJsxElement(node)) return [node.openingElement];
  if (ts.isJsxSelfClosingElement(node)) return [node];
  if (ts.isJsxFragment(node)) return node.children.flatMap(rootTags);
  if (ts.isJsxExpression(node)) return rootTags(node.expression);
  if (ts.isConditionalExpression(node)) return [...rootTags(node.whenTrue), ...rootTags(node.whenFalse)];
  if (ts.isBinaryExpression(node)) return rootTags(node.right);
  return [];
}

/** Exported components of a file: { name, fn, exported }. */
export function components(mod) {
  const exported = new Set();
  for (const { local } of mod.exports.values())
    // `export default memo(Card)` exports Card.
    for (let name = local; name && !exported.has(name); name = aliasOf(mod.values.get(name))) exported.add(name);
  const out = [];
  for (const [name, value] of mod.values) {
    if (!/^[A-Z]/.test(name) && name !== 'default') continue;
    const fn = componentFunction(value);
    if (fn) out.push({ name, fn, exported: exported.has(name), value });
  }
  return out;
}

/** Declared props as name -> { node, optional, mod }. `load` opens the file an imported type lives in. */
function propsOf(mod, { name, fn, value }, load) {
  const props = new Map();
  let allowed = () => true; // narrowed while reading inside Omit<> or Pick<>
  const add = (node, home, optional) => {
    const key = nameOf(node.name);
    if (key && allowed(key) && !props.has(key)) props.set(key, { node, optional, mod: home });
  };
  const readType = (type, home, depth = 0) => {
    if (!type || depth > 8) return;
    if (ts.isParenthesizedTypeNode(type)) return readType(type.type, home, depth);
    if (ts.isIntersectionTypeNode(type) || ts.isUnionTypeNode(type)) return type.types.forEach((t) => readType(t, home, depth + 1));
    if (ts.isTypeLiteralNode(type) || ts.isInterfaceDeclaration(type)) {
      for (const m of type.members) if (ts.isPropertySignature(m) || ts.isMethodSignature(m)) add(m, home, Boolean(m.questionToken));
      for (const h of type.heritageClauses ?? []) for (const t of h.types) readName(t.expression, t.typeArguments, home, depth + 1);
      return;
    }
    if (ts.isTypeReferenceNode(type)) readName(type.typeName, type.typeArguments, home, depth + 1);
  };
  const readName = (id, args, home, depth) => {
    if (!ts.isIdentifier(id)) return;
    if (/^(?:Readonly|Partial|PropsWithChildren|PropsWithRef|Required)$/.test(id.text)) return readType(args?.[0], home, depth);
    if (/^(?:Omit|Pick)$/.test(id.text) && !home.types.has(id.text) && args?.length === 2) {
      const keys = (ts.isUnionTypeNode(args[1]) ? [...args[1].types] : [args[1]]).map((t) => (ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal) ? t.literal.text : null));
      const outer = allowed;
      // Keys that are not written out (keyof X) cannot be told, so nothing is left out for them.
      if (id.text === 'Omit') allowed = (key) => outer(key) && !keys.includes(key);
      else if (!keys.includes(null)) allowed = (key) => outer(key) && keys.includes(key);
      readType(args[0], home, depth);
      allowed = outer;
      return;
    }
    const local = home.types.get(id.text);
    if (local) return readType(ts.isTypeAliasDeclaration(local) ? local.type : local, home, depth);
    const from = home.imports.get(id.text);
    const other = from && load.type(home.file, from);
    if (other) readType(ts.isTypeAliasDeclaration(other.type) ? other.type.type : other.type, other.mod, depth);
  };

  const param = fn.parameters[0];
  readType(param?.type, mod);
  const component = value && unwrap(value);
  if (component && ts.isClassLike(component)) readType(component.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.typeArguments?.[0], mod);
  const annotation = mod.declared.get(name)?.type;
  if (!props.size && annotation && ts.isTypeReferenceNode(annotation)) annotation.typeArguments?.forEach((t) => readType(t, mod));
  if (!props.size && value && ts.isCallExpression(value)) value.typeArguments?.forEach((t) => readType(t, mod));
  if (!props.size && param && ts.isObjectBindingPattern(param.name))
    for (const el of param.name.elements) if (!el.dotDotDotToken) add({ name: el.propertyName ?? el.name, getStart: () => el.getStart() }, mod, true);
  return props;
}

/** The looks a component sets on its root, when the caller's `style` lands there too: look -> places. */
function ownLooks(mod, name, load) {
  const own = new Map();
  const add = (d) => looks(d.prop).forEach((look) => own.set(look, [...(own.get(look) ?? []), { file: d.at, line: d.line, rank: narrowness(d.prop), always: !d.when.length }]));
  const value = mod.values.get(name);
  if (isStyled(value)) styledDecls(mod, value).forEach(add);
  const component = components(mod).find((c) => c.name === name);
  for (const tag of component ? returned(component.fn).flatMap(rootTags) : []) {
    const style = attributes(tag).get('style');
    if (!(style && identifiers(style).includes('style')) && !tag.attributes.properties.some(ts.isJsxSpreadAttribute)) continue;
    // In [style, s.root] the component has the last word, so only what comes before `style` can be overridden.
    const list = style && ts.isJsxExpression(style) ? unwrap(style.expression) : null;
    const last = list && ts.isArrayLiteralExpression(list) ? list.elements.findLastIndex((e) => /(?:^|\.)style$/.test(e.getText())) : -1;
    const parts = last >= 0 ? list.elements.slice(0, last) : style ? [style] : [];
    for (const s of parts.flatMap((p) => styleProps(mod, p))) add({ prop: s.prop, when: s.when, line: lineOf(mod, s.node), at: mod.file });
    sheetDecls(mod, tag, load).forEach(add);
  }
  return own;
}

function looksDisabled(mod, tag, load) {
  if (!PRESSABLE.test(tag.tagName.getText(mod.source))) return null;
  if (tag.attributes.properties.some(ts.isJsxSpreadAttribute)) return null;
  const attrs = attributes(tag);
  if ([...attrs.keys()].some((k) => BLOCKED.test(k))) return null;
  const handler = [...attrs].find(([k]) => PRESS_HANDLER.test(k));
  if (!handler) return null;
  const run = handler[1] && ts.isJsxExpression(handler[1]) ? unwrap(handler[1].expression) : null;
  // onPress={valid ? send : undefined} already blocks the press.
  if (!run || ts.isConditionalExpression(run) || (ts.isBinaryExpression(run) && run.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)) return null;

  const states = [];
  for (const key of ['style', 'className', 'css']) {
    if (!attrs.get(key)) continue;
    for (const s of styleProps(mod, attrs.get(key))) {
      const faded = s.prop === 'opacity' && ts.isNumericLiteral(s.value) && Number(s.value.text) < 1;
      states.push({ when: s.when, faded });
    }
    for (const o of outcomes(mod, attrs.get(key))) if (o.text) states.push({ when: o.when, faded: DISABLED_CLASS.test(o.text) });
  }
  for (const d of sheetDecls(mod, tag, load)) states.push({ when: d.when, faded: d.prop === 'opacity' && parseFloat(d.text) < 1 });
  for (const { when, faded } of states) {
    const cond = when.at(-1);
    if (!cond || identifiers(cond).some((n) => INTERACTION.has(n))) continue; // press feedback
    const text = squash(cond.getText());
    if (faded || DISABLED_NAME.test(text)) return { cond: text, handler: handler[0] };
  }
  return null;
}

const rawColor = ({ prop, line }, value) => ({ rule: 'raw-color', name: camel(prop), line, key: `color ${camel(prop)} ${value}`, text: `${prop}: ${value}` });

/** The same for a stylesheet. Margins are asked about where a component uses the class. */
export function inspectSheet(file, { decls, broken }) {
  if (broken) return [{ rule: 'unreadable-file', key: 'unreadable', name: '', line: broken.line, text: broken.text }];
  return TOKEN_FILE.test(file) ? [] : decls.flatMap((d) => colorsIn(d.prop, d.value).map((c) => rawColor(d, c)));
}

/** The code without comments, layout, semicolons, trailing commas or quote style. */
function tokens(node, source) {
  const out = [];
  const visit = (n) => {
    if (n.kind >= ts.SyntaxKind.FirstJSDocNode && n.kind <= ts.SyntaxKind.LastJSDocNode) return;
    const children = n.getChildren(source);
    if (children.length) return children.forEach(visit);
    const text = ts.isStringLiteral(n) ? JSON.stringify(n.text) : n.getText(source);
    if (/^[)\]}]$/.test(text) && out.at(-1) === ',') out.pop();
    if (text && text !== ';') out.push(text);
  };
  visit(node);
  return out.join(' ');
}

/** The component or hook a node is in. */
function ownerOf(node) {
  for (let n = node.parent; n; n = n.parent) {
    const name = (ts.isFunctionDeclaration(n) || ts.isVariableDeclaration(n)) && n.name && ts.isIdentifier(n.name) ? n.name.text : '';
    if (/^(?:use)?[A-Z]/.test(name)) return name;
  }
  return 'file';
}

function effects(mod) {
  const out = [];
  const visit = (node) => {
    if (ts.isCallExpression(node) && node.arguments.length && EFFECT.test(calleeName(node) ?? '')) {
      // useFocusEffect(useCallback(fn, deps)), or a callback declared above and passed by name.
      const first = unwrap(node.arguments[0]);
      const passed = ts.isIdentifier(first) ? constants(mod).get(first.text) : null;
      const inner = passed ?? first;
      const list = [node, ...(ts.isCallExpression(inner) ? [inner] : [])].flatMap((c) => c.arguments.slice(1)).find((a) => ts.isArrayLiteralExpression(unwrap(a)));
      const code = [node, ...(passed ? [passed] : [])].map((n) => tokens(n, mod.source)).join(' ');
      const deps = list ? `deps ${squash(tokens(list, mod.source)).replace(/ ?([[\].,?]) ?/g, '$1').replace(/,/g, ', ')}` : node.arguments.length > 1 ? `deps ${squash(node.arguments[1].getText(mod.source))}` : 'no dependency list';
      out.push({ node, code, text: `${calleeName(node)}, ${deps}` });
    }
    ts.forEachChild(node, visit);
  };
  visit(mod.source);
  return out;
}

/**
 * Everything in one version of a file that a rule may ask about. The caller subtracts the
 * "before" version by `key`, so only what the change introduced is left.
 */
export function inspect(mod, load) {
  if (mod.broken) return [{ rule: 'unreadable-file', key: 'unreadable', name: '', line: 1, text: ts.flattenDiagnosticMessageText(mod.broken.messageText, ' ') }];
  const out = [];
  const push = (rule, name, node, extra = {}, home = mod) =>
    out.push({ rule, name, line: lineOf(home, node), ...(home === mod ? {} : { at: home.file }), ...extra });

  // One question per component and property, however many branches or media queries set it.
  const marginsOf = (component) => {
    const asked = new Set();
    return ({ prop, text, line, at }) => {
      if (!MARGIN.test(prop) || isNoMargin(text) || asked.has(prop)) return;
      asked.add(prop);
      out.push({ rule: 'outer-margin', name: `${component}.${prop}`, line, at, key: `margin ${component} ${prop}`, text: `${prop}: ${squash(text)}`, component });
    };
  };

  const owners = components(mod);
  const exported = new Set([...mod.exports.values()].map((e) => e.local));
  for (const [name, value] of mod.values) if (/^[A-Z]/.test(name) && exported.has(name) && isStyled(value)) styledDecls(mod, value).forEach(marginsOf(name));
  for (const c of owners.filter((o) => o.exported)) {
    for (const [prop, info] of propsOf(mod, c, load)) {
      const label = `${c.name}.${prop}`;
      if (INNER_STYLE.test(prop) && !ROOT_STYLE.test(prop)) push('inner-style-prop', label, info.node, { key: `style ${label}`, text: prop }, info.mod);
      else if (info.optional && ESCAPE_HATCH.test(prop)) push('escape-hatch-prop', label, info.node, { key: `escape ${label}`, text: prop }, info.mod);
      else if (info.optional && !ROOT_STYLE.test(prop) && !NOT_A_SLOT.test(prop))
        push('single-caller-prop', label, info.node, { key: `prop ${label}`, text: prop, component: c.name, prop }, info.mod);
    }
    const margin = marginsOf(c.name);
    for (const tag of returned(c.fn).flatMap(rootTags)) {
      const attrs = attributes(tag);
      for (const key of ['style', 'css'])
        for (const s of attrs.get(key) ? styleProps(mod, attrs.get(key)) : []) margin({ prop: s.prop, text: s.value.getText(), line: lineOf(mod, s.node), at: mod.file });
      sheetDecls(mod, tag, load).forEach(margin);
      for (const o of attrs.get('className') ? outcomes(mod, attrs.get('className')) : [])
        for (const cls of (o.text ?? '').split(/\s+/))
          if (MARGIN_CLASS.test(cls.split(':').at(-1))) push('outer-margin', `${c.name}.${cls}`, o.node, { key: `margin ${c.name} ${cls.split(':').at(-1).split('-')[0]}`, text: cls, component: c.name });
    }
  }

  if (!TOKEN_FILE.test(mod.file)) {
    const color = (prop, value, node) => {
      for (const o of outcomes(mod, value)) if (o.text && COLOR.test(o.text.trim())) push('raw-color', prop, node, { key: `color ${prop} ${o.text}`, text: `${prop}: ${o.text}` });
    };
    const visit = (node, inStyle) => {
      if (ts.isTaggedTemplateExpression(node) && isStyled(node)) {
        for (const d of readTemplate(node).decls) {
          const inside = COLOR_PROP.test(camel(d.prop)) ? d.parts.flatMap((p) => outcomes(mod, p)).map((o) => o.text?.trim()).filter((t) => t && COLOR.test(t)) : [];
          for (const c of [...colorsIn(d.prop, d.plain), ...inside]) out.push(rawColor(d, c));
        }
      }
      if (ts.isCallExpression(node) && isStyled(node)) inStyle = true;
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.expression.getText() === 'StyleSheet') inStyle = true;
      if (ts.isJsxAttribute(node)) {
        const name = node.name.getText();
        if (COLOR_PROP.test(name) && node.initializer) color(name, node.initializer, node);
        if (name === 'className' && node.initializer) {
          const hit = COLOR_CLASS.exec(node.initializer.getText());
          if (hit) push('raw-color', 'className', node, { key: `color className ${hit[1]}`, text: `className: ${hit[1]}` });
        }
        if (/style$|^css$/i.test(name)) inStyle = true;
      }
      if (inStyle && ts.isPropertyAssignment(node) && COLOR_PROP.test(nameOf(node.name) ?? '')) color(nameOf(node.name), node.initializer, node);
      ts.forEachChild(node, (child) => visit(child, inStyle));
    };
    visit(mod.source, false);
  }

  const templates = (node) => {
    const bad = ts.isTaggedTemplateExpression(node) && isStyled(node) && readTemplate(node).broken;
    if (bad) out.push({ rule: 'unreadable-file', name: 'css', line: bad.line, key: `css ${bad.text}`, text: `CSS in a template: ${bad.text}` });
    ts.forEachChild(node, templates);
  };
  templates(mod.source);

  for (const tag of mod.tags) {
    const style = attributes(tag).get('style');
    const def = style && load.component(mod.file, tag.tagName);
    if (!def || def.mod.file === mod.file) continue;
    const own = ownLooks(def.mod, def.name, load);
    const native = [...def.mod.imports.values()].some((i) => /^react-native$|\/native$/.test(i.from));
    const beaten = (prop) => {
      const rank = narrowness(prop);
      for (const look of looks(prop)) {
        const places = own.get(look) ?? [];
        if (native && places.some((p) => p.always && p.rank > rank)) continue;
        const place = places.find((p) => !native || p.rank <= rank);
        if (place) return place;
      }
      return null;
    };
    const hits = styleProps(mod, style).filter((s) => beaten(s.prop));
    if (!hits.length) continue;
    const names = [...new Set(hits.map((s) => s.prop))].sort();
    const at = beaten(hits[0].prop);
    push('overridden-style', tag.tagName.getText(), tag, { key: `restyle ${def.name} ${names}`, text: `<${tag.tagName.getText()}> style sets ${names.join(', ')}`, detail: `the component sets ${names.length > 1 ? 'them' : 'it'} at ${at.file}:${at.line}`, component: def.name, home: def.mod.file });
  }

  for (const tag of mod.tags) {
    const hit = looksDisabled(mod, tag, load);
    if (!hit) continue;
    const name = tag.tagName.getText(mod.source);
    const owner = owners.find((o) => o.fn.pos <= tag.pos && tag.end <= o.fn.end)?.name ?? 'file';
    push('look-only-disabled', `${owner}.${name}`, tag, { key: `disabled ${owner} ${name} ${hit.cond}`, text: `<${name}> fades on \`${hit.cond}\`, no \`disabled\` prop next to ${hit.handler}` });
  }
  for (const { node, code, text } of effects(mod)) push('changed-effect', ownerOf(node), node, { key: `effect ${code}`, text, proof: code });
  return out;
}
