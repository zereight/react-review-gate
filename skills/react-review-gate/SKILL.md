---
name: react-review-gate
description: Review a React or React Native change with the react-review-gate CLI. Covers component API, styles, hooks, effects, state, data fetching and logic. Use when reviewing or finishing a diff that touches .tsx or .jsx, or when asked whether a prop should be composition instead.
---

The CLI finds places worth a question. You answer each one by reading the code. Go in this order, for a one-file diff too. The project's own conventions win over its advice.

1. `npx github:zereight/react-review-gate init <file> --base <target branch>`, with `<file>` the answer file the project commits, or else a file in a new temporary folder (`mktemp -d`), so reviews never share one. Add `--eslint` if the project's ESLint config has React rules or `@shadcn/lint`, and `--react-doctor` if `react-doctor` is installed.
2. Answer every entry in `<file>`. Open the code at `at` and the component's callers, then decide by the entry's `issue when` and `ok when`. Set `verdict` to `issue` or `ok`, and `reason` to what you saw: a file and line, a token, a caller.
3. `npx github:zereight/react-review-gate verify <file> --base <target branch>` until it exits 0. It checks that each entry has a reason, not that the reason is right.
4. Then read the diff for what the CLI cannot see. Open each list the diff calls for and check every changed file against every item:
   - it adds or changes an effect: [effects](references/effects.md)
   - it touches state, a list, context or conditional JSX: [react](references/react.md)
   - it is React Native: [react-native](references/react-native.md)

   Then check these in any diff:
   - Booleans that exclude each other (`isPrimary` with `isDanger`). Name the meaningless combination. Fix: one `variant` union.
   - A shared component restyled through `className`, or rebuilt by hand. Search the shared components first. Fix: the component, or a variant it has.
   - A compound component without a part it needs, such as a dialog with no title.
   - An outer margin from a global stylesheet, Less or a mixin.
   - A request with no error or loading path, or whose late answer can overwrite a newer one.
   - `disabled` or `loading` that assistive technology is not told about.
   - Logic: say what the change is meant to do, then trace one normal case and one edge case (empty, error, repeated tap).
5. Start the report with the last line `verify` printed. Then give the `issue` entries and what step 4 found, behavior bugs first, each with file:line, evidence and fix. If there are none, say so. The number of props, or a `style` prop on the root, is not a finding by itself.

`react-review-gate --help` has the other options.
