# react-review-gate

[English](README.md)

React·React Native 변경에서 리뷰어가 물어볼 만한 곳을 찾아 주고, 전부 답할 때까지 통과시키지 않는 도구입니다.

예를 들어 여러 화면이 함께 쓰는 `Card`에 `footerNote` prop을 추가했다고 합시다. 린터는 아무 말도 하지 않습니다. react-review-gate는 import를 따라가 실제로 쓰는 곳을 세어 보고 이렇게 묻습니다.

```console
$ npx react-review-gate --base main
src/Card.tsx:2  single-caller-prop
  footerNote (passed at src/Orders.tsx:2, 1 of 3 call sites)
  Only one call site passes this new prop. Could that caller pass children instead?
```

"3곳 중 한 곳만 이 prop을 넘깁니다. 그 화면이 `children`으로 넘기면 되지 않을까요?"라는 뜻입니다. 도구의 출력은 영어입니다.

내 브랜치에서 새로 생긴 것만 봅니다. 원래 있던 코드는 묻지 않습니다.

## 쓰는 법

```sh
npm i -D react-review-gate

npx react-review-gate --base main                       # 1. 질문 보기
npx react-review-gate init answers.json --base main     # 2. 질문을 파일로 저장
npx react-review-gate verify answers.json --base main   # 3. 다 답할 때까지 exit 1
```

2번과 3번 사이에 사람이나 코딩 에이전트가 `verdict`와 `reason`을 채웁니다.

```json
"at": "src/Card.tsx:2",
"question": "Only one call site passes this new prop. Could that caller pass children instead?",
"issue when": "the prop inserts or rearranges content for that one caller. Fix: ...",
"ok when": "it is data or behavior the component owns, or ...",
"verdict": "issue",
"reason": "Orders.tsx:2만 문구 한 줄을 넣으려고 넘긴다"
```

- `issue`: 고쳐야 합니다.
- `ok`: 확인해 보니 괜찮습니다.

`issue`가 있어도 `verify`는 통과합니다. 답이 없거나 이유가 10자보다 짧을 때만 실패합니다. 적은 이유가 맞는지는 도구가 알 수 없습니다.

![다섯 단계. 도구가 브랜치가 갈라진 시점과 지금 코드를 비교하고, import를 따라가 쓰는 곳을 찾고, 규칙별로 질문한다. 사람이나 코딩 에이전트가 issue 또는 ok와 이유를 적는다. 모두 답했으면 exit 0, 하나라도 비었으면 exit 1.](docs/how-it-works.ko.png)

## 무엇을 묻나

| 규칙 | 예시 |
| --- | --- |
| `single-caller-prop` | 함께 쓰는 컴포넌트에 새 prop을 넣었는데 한 화면만 넘김 |
| `inner-style-prop` | `titleStyle`, `iconClassName`처럼 안쪽 요소를 꾸미는 새 prop |
| `escape-hatch-prop` | `renderFooter`, `customHeader`처럼 일부를 통째로 바꾸는 새 prop |
| `outer-margin` | 함께 쓰는 컴포넌트가 스스로 `marginTop`을 가짐 |
| `overridden-style` | `Button`이 정한 안쪽 여백을 `<Button style={{ paddingHorizontal: 4 }}>`로 덮어씀 |
| `raw-color` | 테마 파일 밖에 `#D92D20`을 직접 적음 |
| `look-only-disabled` | 흐려져서 비활성처럼 보이는데 `disabled`가 없는 버튼 |
| `changed-effect` | 새로 넣었거나 본문, 정리 함수, 의존성이 바뀐 `useEffect` |
| `unreadable-file` | 문법 오류가 있어 읽지 못한 파일 |

앞의 일곱 개를 판단하는 법은 이렇습니다.

![결정트리. 규칙 일곱 개마다 코드에 대한 질문 하나로 issue와 고치는 법, 또는 ok와 그 이유로 갈린다.](docs/decision-tree.ko.png)

## 린터

`changed-effect`는 손댄 이펙트마다 묻기만 하고, 버그를 직접 찾지는 않습니다. 훅과 성능 버그는 린터가 많이 찾아 줍니다. 옵션을 붙이면 린터가 새로 찾은 문제도 질문으로 가져옵니다.

```sh
npx react-review-gate --base main --eslint         # 프로젝트의 ESLint 설정을 사용
npx react-review-gate --base main --react-doctor   # 먼저 npm i -D react-doctor@0.9.23
```

## 코딩 에이전트와 함께

[스킬](skills/react-review-gate/SKILL.md)을 넣으면 에이전트가 모든 질문에 답하고, 도구가 못 보는 부분까지 읽습니다. 공식 문서를 바탕으로 정리한 [이펙트](skills/react-review-gate/references/effects.md), [state와 목록](skills/react-review-gate/references/react.md), [React Native](skills/react-review-gate/references/react-native.md) 점검표가 들어 있습니다(영문). 에이전트가 스킬을 읽는 폴더로 복사하세요.

```sh
npx degit zereight/react-review-gate/skills/react-review-gate .claude/skills/react-review-gate
```

## CI에서

답변 파일을 커밋하고 PR마다 확인합니다.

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

## 더 보기

[자세한 설명(영어)](docs/details.md)에 규칙별 예외, 읽을 수 있는 스타일, 린터 버전, 도구가 못 보는 것을 적어 두었습니다.

Node 20 이상이 필요합니다. MIT 라이선스입니다.
