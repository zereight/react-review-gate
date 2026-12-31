# Details

What each part reads, and where it stops. Start with the [README](../README.md).

## Terms

- **Reused component:** one with at least two call sites. `single-caller-prop`, `outer-margin` and `overridden-style` only ask about reused components.
- **Changed:** different from where your branch left `--base`, uncommitted files included. Tests and stories are not checked or counted as call sites.

## What a rule leaves alone

- `inner-style-prop`: `style`, `className` and `containerStyle`, which style the root.
- `escape-hatch-prop`: list renderers such as `renderItem`, `renderRow` and `renderSectionHeader`. Other `render` props are asked about.
- `overridden-style`: margin, width and flex, which only place the component.
- `raw-color`: files whose path has a word like `theme`, `tokens`, `colors` or `palette`, and token definitions such as `--brand: #123` and `$brand: #123`.
- `look-only-disabled`: buttons with a `disabled` prop or similar.
- `changed-effect`: effects that were only moved, reformatted, re-commented or removed. An effect is a call to `useEffect`, `useLayoutEffect`, `useFocusEffect` or any other hook named `use...Effect`. `useEffectEvent` is not one.

## Where it reads styles

- **React Native:** `style` objects, `StyleSheet.create`, styled-components
- **Web:** `.css` and `.scss` files, CSS Modules, styled-components, Emotion (`styled`, `css`), Tailwind classes, `style` objects

When only a stylesheet changes, the components that import it are checked too.

## When an answer stops counting

An answer survives moved lines and unrelated edits. It stops counting when what it was asked about changes: the prop or its one caller, the value, the condition, the code of the effect or the linter's message. Other edits to the same component do not reset it. Running `init` again keeps the answers that still apply.

A reason needs at least 10 characters.

## Linters

- `--eslint` works with ESLint 7 to 10 and your own config. It lints both versions of each changed file and keeps the React messages that are new (`react`, `react-hooks`, `react-native`, `jsx-a11y`, `@eslint-react`, TanStack Query). A message hidden by a new disable comment is asked about too. A config with no React rules only prints a warning.
- `--react-doctor` was tested with `react-doctor@0.9.23`. It keeps the problems that touch a changed line, so an old problem on a line you edit is included. It is asked to stop after 2 minutes, which very large files can exceed.
- On a Tailwind project, add [`@shadcn/lint`](https://github.com/shadcn-ui/lint) to your ESLint 9.30+ config. `--eslint` then also asks about two of its rules: `no-restyle` (a caller changes a component's look with `className`) and `no-raw-colors` (`text-green-500`). Its other rules are left to your normal lint run.
- A missing linter is an error (exit 2). A file that a linter skipped or could not read becomes an item to answer.
- `init` records which linters were used, and `verify` runs them again.

## What it cannot see

- Components rendered without JSX (`createElement`, a component passed as a prop or kept in a config object) are not counted as call sites.
- A call site with `{...props}` may pass the prop. The output says how many there are.
- Imports it cannot resolve are counted by name, and the output says so. It reads `tsconfig` paths, workspace packages, re-exports, aliases, `memo`, `lazy(() => import())` and `Card.Header` style members.
- Booleans that exclude each other need judgment. The skill covers them; the CLI does not.
- A class is matched to a stylesheet only when the component imports that file. Margins in a global stylesheet loaded elsewhere are not linked to a component; its colors are still checked.
- Only a selector that is exactly the class (`.card`) counts as the component's own style, inside `@media` and SCSS nesting too. `.page .card` does not.
- Less, Sass's indented syntax, and margins set by a mixin (`@include`, `${mixin}`) are not read. Tailwind's palette colors (`bg-red-500`) need `@shadcn/lint`, see above.
- `overridden-style` compares `style` only. For Tailwind classes use `@shadcn/lint`. It cannot read style helpers imported from another file, such as `atoms.p_md`.
- `raw-color` does not know whether you have a matching token.
- `look-only-disabled` does not read the handler's body.
- `changed-effect` reads the effect call and a `const` callback passed to it by name. A change inside another function the effect calls is not asked about.
- Business logic, and whether state lives in the right place. The skill has questions for those.

## What it runs

Node 20 or later. It uses `typescript`, `postcss` and `postcss-scss` as parsers. The built-in rules do not run your code or use the network. `--eslint` and `--react-doctor` run those tools, and your ESLint config with them.
