import scss from 'postcss-scss';
import ts from 'typescript';

export const isSheet = (file) => /\.s?css$/.test(file) && !/\.min\.css$/.test(file);
export const camel = (prop) => prop.replace(/^-+/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());

const PASS_THROUGH = /^(?:media|supports|layer|container|include|scope)$/;
const STYLED = /^(?:styled|css|createGlobalStyle|keyframes|injectGlobal)$/;

/** Full selectors of a node, with SCSS nesting applied. '' is the styled component itself. */
function selectors(node) {
  if (node.type === 'root') return [''];
  if (node.type === 'atrule') return PASS_THROUGH.test(node.name) ? selectors(node.parent) : [];
  if (node.type !== 'rule') return selectors(node.parent);
  return selectors(node.parent).flatMap((parent) =>
    node.selectors.map((s) => (s.includes('&') ? s.replaceAll('&', parent) : parent ? `${parent} ${s}` : s).trim()),
  );
}

/** Declarations of a stylesheet: { prop, value, line, selectors }. */
export function readSheet(text) {
  try {
    const decls = [];
    scss.parse(text).walkDecls((d) => {
      // `--brand: #123` and `$brand: #123` define a token; they do not use a raw value.
      if (/^(?:--|\$)/.test(d.prop)) return;
      decls.push({ prop: d.prop, value: d.value, line: d.source.start.line, selectors: selectors(d.parent) });
    });
    return { decls, broken: null };
  } catch (error) {
    if (error.name !== 'CssSyntaxError') throw error;
    return { decls: [], broken: { text: error.reason, line: error.line ?? 1 } };
  }
}

/** True for styled.div`...`, styled(Card)({...}), css`...` and the like. */
export function isStyled(node) {
  if (!node || !(ts.isTaggedTemplateExpression(node) || ts.isCallExpression(node))) return false;
  while (!ts.isIdentifier(node)) {
    if (ts.isTaggedTemplateExpression(node)) node = node.tag;
    else if (ts.isCallExpression(node) || ts.isPropertyAccessExpression(node)) node = node.expression;
    else return false;
  }
  return STYLED.test(node.text);
}

const templates = new WeakMap();

/** The CSS inside a tagged template. Each ${...} becomes a name, so the rest still parses. */
export function readTemplate(node) {
  if (templates.has(node)) return templates.get(node);
  const source = node.getSourceFile();
  const { template } = node;
  const spans = ts.isTemplateExpression(template) ? [...template.templateSpans] : [];
  const pieces = [ts.isTemplateExpression(template) ? template.head : template, ...spans.map((s) => s.literal)].map((p) => p.rawText ?? p.text);
  let css = pieces[0];
  spans.forEach((span, i) => {
    const gap = `/*${'\n'.repeat(source.text.slice(span.getFullStart(), span.literal.getStart(source)).split('\n').length - 1)}*/`;
    const next = pieces[i + 1];
    // A mixin on its own line is not part of a declaration.
    const alone = /(?:^|[;{}]|\*\/|\/\/[^\n]*\n)\s*$/.test(css) && /^[ \t]*(?:[;}\r\n]|$)/.test(next);
    css += (alone ? gap : `x__${i}__x${gap.length > 4 ? gap : ''}`) + next;
  });
  css = css.replace(/&:[ \t]+x__/g, '&:x__'); // `&: ${hover}` is a selector, not a declaration
  // css`2px solid ${line}` is a value to reuse, with no declaration in it.
  const sheet = /[:{]/.test(css) ? readSheet(css) : { decls: [], broken: null };
  const first = source.getLineAndCharacterOfPosition(template.getStart(source)).line;
  const show = (value) => value.replace(/x__(\d+)__x/g, (_, i) => `\${${spans[i].expression.getText(source)}}`);
  const result = {
    broken: sheet.broken && { ...sheet.broken, line: first + sheet.broken.line },
    decls: sheet.decls.map((d) => ({
      ...d,
      line: first + d.line,
      value: show(d.value),
      plain: d.value.replace(/x__\d+__x/g, ' '),
      parts: [...d.value.matchAll(/x__(\d+)__x/g)].map((m) => spans[m[1]].expression),
    })),
  };
  templates.set(node, result);
  return result;
}

const NAMED = 'black|white|red|green|blue|gray|grey|orange|yellow|purple|pink|brown|cyan|magenta';
const LITERAL = /#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})(?![\w-])|\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch)a?\(\s*[-.\d][^()]*\)/gi;
const NAMED_RE = new RegExp(`(?<![\\w$@.-])(?:${NAMED})(?![\\w(.-])`, 'gi');
const TAKES_COLOR = /color$|^(?:background|border|outline|fill|stroke|box-shadow|text-shadow|text-decoration|column-rule|caret|border-(?:top|right|bottom|left|block|inline)(?:-start|-end)?)$/i;

/** Hand-written colors in a CSS value. `var(--x, #fff)` and url() are left out. */
export function colorsIn(prop, value) {
  const text = value.replace(/url\([^)]*\)|"[^"]*"|'[^']*'/gi, ' ').replace(/var\((?:[^()]|\([^()]*\))*\)/g, ' ');
  return [...new Set([...(text.match(LITERAL) ?? []), ...(TAKES_COLOR.test(prop) ? text.replace(LITERAL, ' ').match(NAMED_RE) ?? [] : [])])];
}
