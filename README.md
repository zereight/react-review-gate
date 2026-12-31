# react-review-gate

[한국어](README.ko.md)

Finds the spots in a React or React Native change that a reviewer should ask about, and fails until each one has an answer.

Say your branch adds a `footerNote` prop to a shared `Card`. A linter sees nothing wrong. react-review-gate follows the imports and asks:

```console
$ npx react-review-gate --base main
src/Card.tsx:2  single-caller-prop
  footerNote (passed at src/Orders.tsx:2, 1 of 3 call sites)
  Only one call site passes this new prop. Could that caller pass children instead?
```

It only looks at what your branch adds.

## Use it

```sh
npm i -D react-review-gate

npx react-review-gate --base main                       # 1. see the questions
npx react-review-gate init answers.json --base main     # 2. write them to a file
npx react-review-gate verify answers.json --base main   # 3. exit 1 until all are answered
```

Between steps 2 and 3, you or your coding agent fill in `verdict` and `reason`:

```json
"at": "src/Card.tsx:2",
"question": "Only one call site passes this new prop. Could that caller pass children instead?",
"issue when": "the prop inserts or rearranges content for that one caller. Fix: ...",
"ok when": "it is data or behavior the component owns, or ...",
"verdict": "issue",
"reason": "Only Orders.tsx:2 passes it, to add a line of text"
```

`ok` is a fine answer. The gate fails when nobody looked, not when it found something. A reason needs at least 10 characters, but the tool cannot tell whether it is right.

![Five steps. The tool compares the branch with where it left the base, follows imports to the real call sites, and asks by rule. A person or coding agent answers issue or ok with a reason. Verify exits 0 when all are answered and 1 while any is open.](docs/how-it-works.png)

## What it asks about

| Rule | Example |
| --- | --- |
| `single-caller-prop` | A new prop on a shared component that only one screen passes |
| `inner-style-prop` | A new `titleStyle` or `iconClassName` |
| `escape-hatch-prop` | A new `renderFooter`, `customHeader` or `overrideX` |
| `outer-margin` | A shared component that now sets its own `marginTop` |
| `overridden-style` | `<Button style={{ paddingHorizontal: 4 }}>`, when `Button` sets its own padding |
| `raw-color` | A new `#D92D20` outside your theme files |
| `look-only-disabled` | A button that fades when the form is invalid, but has no `disabled` |
| `changed-effect` | A `useEffect` that is new, or whose body, cleanup or dependencies changed |
| `unreadable-file` | A changed file with a syntax error |

How to decide on the first seven:

![Decision tree. For seven rules, one question about the code leads to issue with a fix, or to ok with a reason.](docs/decision-tree.png)

## Linters

`changed-effect` asks about every effect you touch, but does not look for the bug itself. Linters find many hook and performance bugs. Add a flag, and their new messages become questions too:

```sh
npx react-review-gate --base main --eslint         # your ESLint config
npx react-review-gate --base main --react-doctor   # needs: npm i -D react-doctor@0.9.23
```

## With a coding agent

The [skill](skills/react-review-gate/SKILL.md) makes an agent answer every question, then read the diff for what the tool cannot see. It has checklists for [effects](skills/react-review-gate/references/effects.md), [state and lists](skills/react-review-gate/references/react.md) and [React Native](skills/react-review-gate/references/react-native.md), drawn from the official docs. Copy it to where your agent reads skills:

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
- run: npx react-review-gate verify answers.json --base "origin/$GITHUB_BASE_REF"
```

## More

[Details](docs/details.md): what each rule leaves alone, which styles it reads, linter versions, and what it cannot see.

Needs Node 20 or later. MIT.
