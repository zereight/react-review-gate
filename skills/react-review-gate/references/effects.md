# Effects

For each effect the diff adds or changes (`useEffect`, `useLayoutEffect`, `useFocusEffect`, or a hook that wraps one). First say in one sentence which outside system it keeps in sync: a server, a timer, a subscription, a native module, the DOM. Then check:

1. **No outside system.** It only computes a value from props or state, or sets state that another effect reacts to. Fix: compute it while rendering, or set all of it in the event handler.
2. **Work that belongs to an event.** It submits, buys, navigates or shows a message because a flag or value changed, though the cause was a tap. It can also run on mount or when the value is restored. Fix: call it in the handler. Work caused by the screen being shown, such as a view event, stays in the effect.
3. **Nothing undone.** It subscribes, starts a timer or opens a connection and returns no cleanup, or the cleanup removes a different function than the one added. Name what keeps running after unmount.
4. **A late answer wins.** It starts async work for a value that can change, and an older response can set state after a newer one. Fix: abort, or an `ignore` flag set in cleanup.
5. **Runs too often.** A dependency is an object, array or function created on every render, so it re-subscribes or refetches each time. Trace where the value is created. Fix: create it inside the effect, or depend on the primitive fields.
6. **Reads an old value.** A dependency is missing or silenced, or a long-lived callback captured the first render's state. Name the value and when it goes stale. Fix: add the dependency, use `setX((x) => ...)`, or `useEffectEvent` (React 19.2+) when the effect should not rerun for it.
7. **Tells the parent.** It calls `onChange` or similar after its own state changed. Fix: call it in the same handler, or let the parent own the state.

Not a finding: a double run in development (Strict Mode does that), a fetch in an effect that already ignores or aborts late answers, or an empty dependency list when the effect reads nothing that changes.

Sources: [You might not need an Effect](https://react.dev/learn/you-might-not-need-an-effect), [Synchronizing with Effects](https://react.dev/learn/synchronizing-with-effects), [Removing Effect dependencies](https://react.dev/learn/removing-effect-dependencies), [useEffectEvent](https://react.dev/reference/react/useEffectEvent)
