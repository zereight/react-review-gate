# react-review-gate

Lists what a React or React Native change needs an answer for, and fails until every item has one.

A linter reads one file at a time, so it cannot tell that a new prop on your shared `Card` is passed by one screen out of twelve. react-review-gate follows imports to find the real call sites, and it only looks at what your branch adds.

```sh
npm i -D github:zereight/react-review-gate   # not on npm yet
```

```console
$ npx react-review-gate --base main
src/Card.tsx:2  single-caller-prop
  footerNote (passed at src/Orders.tsx:2, 1 of 3 call sites)
  Only one call site passes this new prop. Could that caller pass children instead?

src/Card.tsx:4  outer-margin
  marginTop: 16 (3 call sites)
  This reusable component now sets its own outer margin. Should the parent set the spacing?

2 candidates in 2 changed files, compared with main
```

## How it works

The tool finds the places, you or your coding agent decide, and `verify` makes sure none was skipped. It checks that a reason is there, not that it is right.

![Five steps. The tool compares the branch with where it left the base, follows imports to the real call sites, and asks by rule. A person or coding agent answers issue or ok with a reason. Verify exits 0 when all are answered and 1 while any is open.](docs/how-it-works.png)

## The built-in rules

| Rule | What it reports |
| --- | --- |
| `single-caller-prop` | A new optional prop on a reused component that exactly one call site passes |
| `inner-style-prop` | A new `titleStyle`, `iconClassName` or similar. `style`, `className` and `containerStyle` are fine |
| `escape-hatch-prop` | A new `renderFooter`, `customHeader` or `overrideX`. List renderers (`renderItem`, `renderRow`, `renderSectionHeader`) are fine; other `render` props are asked about |
| `outer-margin` | A reused component whose root now sets its own margin |
| `overridden-style` | A caller whose `style` changes a color, font, padding, border or radius that the shared component sets on its root. Placing it (margin, width, flex) is fine |
| `raw-color` | A new hand-written color, outside files whose path has a word like `theme`, `tokens`, `colors` or `palette` |
| `look-only-disabled` | A button that fades in some state but has no `disabled` prop or similar. The handler's body is not read |
| `unreadable-file` | A changed file with a syntax error, so it is not skipped silently |

For example, `overridden-style` asks about a caller that changes how a shared component looks, not where it sits:

```tsx
// Button.tsx sets paddingHorizontal: 16 and accepts `style`
<Button style={{ paddingHorizontal: 4 }}>Save</Button> // asked: this button is now narrower than the rest
<Button style={{ marginTop: 8 }}>Save</Button>         // fine: same button, placed lower
<Button size="small">Save</Button>                     // the usual fix: a variant every screen can use
```

"Reused" means at least two call sites; the other rules apply to any component. Tests and stories are not counted or checked.

## Is it an issue?

One question about the code settles each candidate from the rules above. The exception is `unreadable-file`: fix the syntax, or review the file by hand. [The skill](skills/react-review-gate/SKILL.md) has the same rules as text, with a few more exceptions.

![Decision tree. For seven rules, one question about the code leads to issue with a fix, or to ok with a reason.](docs/decision-tree.png)

## Hooks, effects, state and performance

Good linters exist for these, so react-review-gate asks about their results instead of copying their rules:

```sh
npx react-review-gate --base main --eslint         # your ESLint and your config, versions 7 to 10
npx react-review-gate --base main --react-doctor   # needs: npm i -D react-doctor@0.9.23
```

- `--eslint` lints both versions of each changed file and keeps the React messages that are new (`react`, `react-hooks`, `react-native`, `jsx-a11y`, `@eslint-react`, TanStack Query). A message hidden by a new disable comment is asked about too.
- `--react-doctor` keeps the problems that touch a changed line, so an old problem on a line you edit is included. Other versions may work but are not tested. It is asked to stop after 2 minutes, which very large files can exceed.
- A missing linter is an error (exit 2). A file that a linter skipped or could not read becomes an item to answer. An ESLint config with no React rules only prints a warning.

`init` records which linters were used, and `verify` runs them again.

On a Tailwind project, add [`@shadcn/lint`](https://github.com/shadcn-ui/lint) to your ESLint 9.30+ config. `--eslint` then also asks about two of its rules: `no-restyle` (a caller changes a component's look with `className`) and `no-raw-colors` (`text-green-500`). Its other rules are left to your normal lint run.

Business logic, and whether state lives in the right place, need a reader. The skill has questions for those.

## Where it reads styles

- **React Native:** `style` objects, `StyleSheet.create`, styled-components
- **Web:** `.css` and `.scss` files, CSS Modules, styled-components, Emotion (`styled`, `css`), Tailwind classes, `style` objects

When only a stylesheet changes, the components that import it are checked too. Token definitions such as `--brand: #123` and `$brand: #123` are not reported as raw colors.

## Every candidate gets an answer

A candidate is a question, not a verdict: one caller may be exactly right. So react-review-gate does not fail a build because it found something. It fails when nobody looked.

```sh
npx react-review-gate init answers.json --base main     # one entry per candidate
# fill in "verdict" ("issue" or "ok") and "reason" for each
npx react-review-gate verify answers.json --base main   # exit 1 while any is missing
```

An answer survives moved lines and unrelated edits. It stops counting when what it was asked about changes: the prop or its one caller, the value, the condition or the linter's message. Other edits to the same component do not reset it. Running `init` again keeps the answers that still apply.

react-review-gate checks that each answer has a verdict and a reason of at least 10 characters. It cannot tell whether the reason is right.

## With a coding agent

[`skills/react-review-gate/SKILL.md`](skills/react-review-gate/SKILL.md) tells an agent how to judge each rule and makes it run `verify` before it reports. Copy the folder to where your agent reads skills, for example:

```sh
npx degit zereight/react-review-gate/skills/react-review-gate .claude/skills/react-review-gate
```

## In CI

Commit the answer file, and check it on pull requests:

```yaml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0 # react-review-gate needs the commit your branch left from
- uses: actions/setup-node@v4
  with:
    node-version: 22
- run: npm ci
- run: npx react-review-gate verify react-review-gate.json --base "origin/$GITHUB_BASE_REF"
```

## What it cannot see

- Components rendered without JSX (`createElement`, a component passed as a prop or kept in a config object) are not counted as call sites.
- A call site with `{...props}` may pass the prop. The output says how many there are.
- Imports it cannot resolve are counted by name, and the output says so. It reads `tsconfig` paths, workspace packages, re-exports, aliases, `memo` and `Card.Header` style members.
- Booleans that exclude each other need judgment. The skill covers them; the CLI does not.
- A class is matched to a stylesheet only when the component imports that file. Margins in a global stylesheet loaded elsewhere are not linked to a component; its colors are still checked.
- Only a selector that is exactly the class (`.card`) counts as the component's own style, inside `@media` and SCSS nesting too. `.page .card` does not.
- Less, Sass's indented syntax, and margins set by a mixin (`@include`, `${mixin}`) are not read. Tailwind's palette colors (`bg-red-500`) need `@shadcn/lint`, see above.
- `overridden-style` compares `style` only. For Tailwind classes use `@shadcn/lint`. It cannot read style helpers imported from another file, such as `atoms.p_md`.
- `raw-color` does not know whether you have a matching token.

Node 20 or later. It uses `typescript`, `postcss` and `postcss-scss` as parsers. The built-in rules do not run your code or use the network. `--eslint` and `--react-doctor` run those tools, and your ESLint config with them.

## License

MIT
