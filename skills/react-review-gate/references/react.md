# State, lists and rendering

1. **State that can be calculated.** It copies a prop, or props and other state already give it. Say which update leaves it stale. Fix: calculate it while rendering. A prop meant only as a starting value is fine when its name says so (`initialValue`).
2. **State kept for the wrong item.** A form or detail view stays mounted while its id changes, so the last item's input shows for the next one. Fix: `key={id}` where it is rendered.
3. **State changed in place.** `push`, `sort`, `splice` or assignment on a prop or state value. The screen may not update, and the caller's data changes too. Fix: copy first.
4. **Unstable keys.** An index key on a list that can be reordered, filtered or added to at the front, when rows hold state or input: the state moves to another row. `Math.random()` as a key resets every row on each render. An index is fine for a list that never changes.
5. **A component defined inside a component.** It is a new type on every render, so everything under it loses its state. Fix: move it out.
6. **A number before `&&`.** `{count && <Row />}` renders `0`. In React Native, a bare `0` outside `<Text>` is an error. Fix: `count > 0 &&`.
7. **Context that updates everyone.** A provider's `value` is a new object each render and has many consumers, or values that change often share a context with values that rarely do. Fix: memoize the value, or split the context.
8. **Memoization.** Ask for `memo`, `useMemo` or `useCallback` only with a cost you can name: a long list, a heavy calculation, a memoized child that a new prop defeats. With React Compiler on, do not ask for them: it already does this for the code it compiles.

Sources: [Choosing the state structure](https://react.dev/learn/choosing-the-state-structure), [Preserving and resetting state](https://react.dev/learn/preserving-and-resetting-state), [Rendering lists](https://react.dev/learn/rendering-lists), [Conditional rendering](https://react.dev/learn/conditional-rendering), [useContext](https://react.dev/reference/react/useContext), [memo](https://react.dev/reference/react/memo)
