---
name: react-review-gate
description: Review a React or React Native change with the react-review-gate CLI. Covers component API, styles, hooks, effects, state, data fetching and logic. Use when reviewing or finishing a diff that touches .tsx or .jsx, or when asked whether a prop should be composition instead.
---

`react-review-gate` finds places worth a question. You answer each one by reading the code. A candidate is not a finding until you have opened its callers.

## Steps

1. Write the answer file outside the repository:
   `npx github:zereight/react-review-gate init /tmp/react-review-gate.json --base <target branch>`
   Add `--eslint` if the project has an ESLint config with React rules or `@shadcn/lint`, and `--react-doctor` if `react-doctor` is installed. Done when it prints the number of candidates.
2. For each entry, open the file at `at`. Open the call site too: `found` names it for `single-caller-prop`; for `inner-style-prop` and `outer-margin`, search for the component's callers. Then set `verdict` to `issue` or `ok` and write a `reason` that names what you saw (a file and line, a token, a caller). "Looks fine" is not a reason.
3. Read the diff once for what the CLI cannot see:
   - Added booleans that exclude each other (`isPrimary` with `isDanger`). Name the meaningless combination the types allow. Fix: one `variant` union.
   - A caller that changes a shared component's color, type or padding through `className` or `style`. Fix: a variant it already has; a new variant only if other callers need it. Placing it (width, margin, grid position) is fine. `<Button style={{ paddingHorizontal: 4 }}>` makes one button narrower than the rest, so suggest `<Button size="small">`; `<Button style={{ marginTop: 8 }}>` only moves it.
   - Markup built by hand where the project already has the component: a styled `span` for its badge, buttons in a loop with an active state for its toggle group. Search the shared components before you say so.
   - A compound component used without a part it needs: a dialog with no title (a visually hidden one is enough), a tab outside its list, an avatar with no fallback. Read the component to see what it needs.
   - Outer margins in a global stylesheet the component does not import, in Less, or in a mixin.
   - State that can be computed from props or other state, or that copies a prop and goes stale.
   - Requests with no error or loading path, or whose late answer can overwrite a newer one.
   - Logic: say what the change is meant to do, then trace one normal case and one edge case (empty, error, repeated tap) through the code.
   - `disabled` or `loading` that assistive technology is never told about.
4. Run `npx github:zereight/react-review-gate verify /tmp/react-review-gate.json --base <target branch>`. It only checks that every entry has a verdict and a reason, so exit 0 is necessary, not proof that the reasons are good.
5. Report only the `issue` entries and what step 3 found, each with file:line, the evidence and the fix. If there are none, say so.

## Judging

The project's own conventions win over this table.

| Rule | It is an issue when | It is ok when |
| --- | --- | --- |
| `single-caller-prop` | the prop inserts or rearranges content for that one caller. Fix: `children` or an existing slot | it is data or behavior the component owns, or more callers are coming in this change |
| `inner-style-prop` | the caller's override depends on the component's internals. Fix: `variant`, `size` or `children` | the component is a thin wrapper and the prop is forwarded to a library |
| `escape-hatch-prop` | it lets one screen replace a part the component is meant to control. Fix: see below | the replaced part is the reason the component exists, as in a list or a table |
| `outer-margin` | callers need different spacing, or one cancels it. Fix: the parent sets `gap` or a wrapper | every caller wants the same offset, such as an optical adjustment |
| `raw-color` | a token with that meaning exists. Name it | no token matches, or the color is not themed (a shadow, a scrim over a photo, a brand logo) |
| `look-only-disabled` | the handler still runs in that state. This is a behavior bug: report it above style notes | the handler returns early in that state (the CLI does not read its body), the press is meant to explain why it is unavailable, or the fade means something else, such as hidden until hover |
| `overridden-style`, `shadcn/no-restyle` | an existing variant or size gives that look, or the override undoes the design. Name the variant | the component is unstyled by design, or the class only places it |
| `shadcn/no-raw-colors` | same as `raw-color` | same as `raw-color` |
| any other linter rule (`react-hooks/...`) | the bug it describes can happen here. Say how | you can name why it cannot. A disable comment is not a reason |
| `unchecked-by-linter` | never by itself | a second run finished, or you reviewed the files by hand |
| `unreadable-file` | the syntax error is real | the parser does not support the syntax. Then review the file by hand |

## Fixing a component that keeps gaining props

Keep the simple API for the common case. For the rest, export the parts it is built from, and build both from the same parts:

```tsx
// common case: the footer cannot end up inside the scroll area
<FormLayout footer={<Submit />}>{fields}</FormLayout>

// unusual case: same parts, arranged by the caller
<FormLayout.Root>
  <FormLayout.Content onScrollEnd={unlock}>{terms}</FormLayout.Content>
  <FormLayout.Footer><Submit disabled={!read} /></FormLayout.Footer>
</FormLayout.Root>
```

Suggest this only when callers already need different arrangements. For one caller, `children` is enough.

Do not raise the number of props by itself, or a `style` prop on the root.
