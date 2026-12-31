# propsmell

Finds React and React Native component API smells that a change adds, and fails until someone has answered every one.

A linter reads one file at a time, so it cannot tell that a new prop on your shared `Card` is passed by one screen out of twelve. propsmell follows imports to find the real call sites, and it only looks at what your branch adds.

```console
$ npx propsmell --base main
src/Card.tsx:2  single-caller-prop
  footerNote (passed at src/Orders.tsx:2, 1 of 3 call sites)
  Only one call site passes this new prop. Could that caller pass children instead?

src/Card.tsx:4  outer-margin
  marginTop: 16 (3 call sites)
  This reusable component now sets its own outer margin. Should the parent set the spacing?

2 candidates in 2 changed files, compared with main
```

## The six rules

| Rule | What it reports |
| --- | --- |
| `single-caller-prop` | A new optional prop on a reused component that exactly one call site passes |
| `inner-style-prop` | A new `titleStyle`, `iconClassName` or similar. `style`, `className` and `containerStyle` are fine |
| `outer-margin` | A reused component whose root now sets its own margin |
| `raw-color` | A new hand-written color, outside files whose path has a word like `theme`, `tokens`, `colors` or `palette` |
| `look-only-disabled` | A button that fades in some state but has no `disabled` prop or similar. The handler's body is not read |
| `unreadable-file` | A changed file with a syntax error, so it is not skipped silently |

"Reused" means at least two call sites; the other rules apply to any component. Tests and stories are not counted or checked.

## Where it reads styles

- **React Native:** `style` objects, `StyleSheet.create`, styled-components
- **Web:** `.css` and `.scss` files, CSS Modules, styled-components, Emotion (`styled`, `css`), Tailwind classes, `style` objects

When only a stylesheet changes, the components that import it are checked too. Token definitions such as `--brand: #123` and `$brand: #123` are not reported as raw colors.

## Every candidate gets an answer

A candidate is a question, not a verdict: one caller may be exactly right. So propsmell does not fail a build because it found something. It fails when nobody looked.

```sh
npx propsmell init answers.json --base main     # one entry per candidate
# fill in "verdict" ("issue" or "ok") and "reason" for each
npx propsmell verify answers.json --base main   # exit 1 while any is missing
```

An answer survives moved lines and unrelated edits. It stops counting when the code it is about changes. Running `init` again keeps the answers that still apply.

propsmell checks that each answer has a verdict and a reason of at least 10 characters. It cannot tell whether the reason is right.

## With a coding agent

[`skills/propsmell/SKILL.md`](skills/propsmell/SKILL.md) tells an agent how to judge each rule and makes it run `verify` before it reports. Copy the folder to where your agent reads skills, for example:

```sh
npx degit zereight/propsmell/skills/propsmell .claude/skills/propsmell
```

## In CI

Commit the answer file, and check it on pull requests:

```yaml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0 # propsmell needs the commit your branch left from
- uses: actions/setup-node@v4
  with:
    node-version: 22
- run: npx propsmell verify propsmell.json --base "origin/$GITHUB_BASE_REF"
```

## What it cannot see

- Components rendered without JSX (`createElement`, a component passed as a prop or kept in a config object) are not counted as call sites.
- A call site with `{...props}` may pass the prop. The output says how many there are.
- Imports it cannot resolve are counted by name, and the output says so. It reads `tsconfig` paths, workspace packages, re-exports, aliases, `memo` and `Card.Header` style members.
- Booleans that exclude each other need judgment. The skill covers them; the CLI does not.
- A class is matched to a stylesheet only when the component imports that file. Margins in a global stylesheet loaded elsewhere are not linked to a component; its colors are still checked.
- Only a selector that is exactly the class (`.card`) counts as the component's own style, inside `@media` and SCSS nesting too. `.page .card` does not.
- Less, Sass's indented syntax, and margins set by a mixin (`@include`, `${mixin}`) are not read. Neither are Tailwind's palette colors (`bg-red-500`).
- `raw-color` does not know whether you have a matching token.

Node 20 or later. It uses `typescript`, `postcss` and `postcss-scss` as parsers. It does not run your code or use the network.

## License

MIT
