---
name: propsmell
description: Review the component API of a React or React Native change with the propsmell CLI. Use when reviewing or finishing a diff that adds or edits components (.tsx, .jsx), or when asked whether a prop should be composition instead.
---

`propsmell` finds places worth a question. You answer each one by reading the code. A candidate is not a finding until you have opened its callers.

## Steps

1. Write the answer file outside the repository:
   `npx propsmell init /tmp/propsmell.json --base <target branch>`
   Done when it prints the number of candidates.
2. For each entry, open the file at `at`. Open the call site too: `found` names it for `single-caller-prop`; for `inner-style-prop` and `outer-margin`, search for the component's callers. Then set `verdict` to `issue` or `ok` and write a `reason` that names what you saw (a file and line, a token, a caller). "Looks fine" is not a reason.
3. Read the diff once for what the CLI cannot see:
   - Added booleans that exclude each other (`isPrimary` with `isDanger`). Name the meaningless combination the types allow. Fix: one `variant` union.
   - Outer margins in a global stylesheet the component does not import, in Less, or in a mixin.
   - `disabled` or `loading` that assistive technology is never told about.
4. Run `npx propsmell verify /tmp/propsmell.json --base <target branch>`. It only checks that every entry has a verdict and a reason, so exit 0 is necessary, not proof that the reasons are good.
5. Report only the `issue` entries and what step 3 found, each with file:line, the evidence and the fix. If there are none, say so.

## Judging

The project's own conventions win over this table.

| Rule | It is an issue when | It is ok when |
| --- | --- | --- |
| `single-caller-prop` | the prop inserts or rearranges content for that one caller. Fix: `children` or an existing slot | it is data or behavior the component owns, or more callers are coming in this change |
| `inner-style-prop` | the caller's override depends on the component's internals. Fix: `variant`, `size` or `children` | the component is a thin wrapper and the prop is forwarded to a library |
| `outer-margin` | callers need different spacing, or one cancels it. Fix: the parent sets `gap` or a wrapper | every caller wants the same offset, such as an optical adjustment |
| `raw-color` | a token with that meaning exists. Name it | no token matches, or the color is not themed (a shadow, a scrim over a photo, a brand logo) |
| `look-only-disabled` | the handler still runs in that state. This is a behavior bug: report it above style notes | the handler returns early in that state (the CLI does not read its body), the press is meant to explain why it is unavailable, or the fade means something else, such as hidden until hover |
| `unreadable-file` | the syntax error is real | the parser does not support the syntax. Then review the file by hand |

Do not raise the number of props by itself, or a `style` prop on the root.
