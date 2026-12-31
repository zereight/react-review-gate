# React Native

1. **Long lists.** Data that can grow is drawn with `.map` in a `ScrollView`, or a `FlatList` sits in a `ScrollView` of the same direction: every row is rendered at once. Fix: one `FlatList` with a header and footer. A short fixed list is fine in a `ScrollView`.
2. **Rows that do not update.** `renderItem` keeps the same identity (memoized, or defined outside the component) but depends on a value that is not in `data` or `extraData`. The rows keep showing the old value. Fix: pass the value in `extraData`, and list it in `useCallback`'s dependencies.
3. **State inside rows.** `FlatList` drops a row's state once it scrolls far enough away. Fix: keep it with the data.
4. **Screens that stay mounted.** In a stack, the screen below stays mounted, so `useEffect(..., [])` does not run again on return and its cleanup does not run on leaving. For work tied to being visible, use `useFocusEffect` with `useCallback` (React Navigation).
5. **Android back.** A `BackHandler` listener that returns `true` when it did nothing traps the user. One that is never removed, or that stays active under another screen, takes that screen's back press.
6. **Background.** On iOS `AppState` also becomes `inactive` for a call or Notification Center. Code that locks, logs out or refetches on "not active" runs then too.
7. **Text.** A string outside `<Text>` is an error. A fixed height around text cuts it off at large font sizes and in longer languages.
8. **Images.** A remote image with no size does not show.
9. **Keyboard and edges.** The keyboard covers an input low on the screen, often on one platform only. Or content sits under the notch or home bar because nothing applies the insets from `react-native-safe-area-context`; React Native's own `SafeAreaView` is deprecated.
10. **Animation.** `Animated` with `useNativeDriver: true` on a layout property such as `height` fails; it takes `transform` and `opacity`. State set on every scroll or gesture event runs the whole component each time.
11. **One platform only.** Something in the diff works on one platform: `shadowOffset`, `shadowOpacity` and `shadowRadius` (iOS), `elevation` (Android), a permission, a native module. Say what the other one shows.
12. **Touch and screen readers.** An icon-only button with no `accessibilityLabel`, or a selected or disabled state missing from `accessibilityState`.

Report a performance item only with the reason it is slow here: how much data, how often it runs.

Sources: React Native docs on [FlatList](https://reactnative.dev/docs/flatlist), [AppState](https://reactnative.dev/docs/appstate), [BackHandler](https://reactnative.dev/docs/backhandler), [images](https://reactnative.dev/docs/images), [animations](https://reactnative.dev/docs/animations), [accessibility](https://reactnative.dev/docs/accessibility); [React Navigation lifecycle](https://reactnavigation.org/docs/navigation-lifecycle)
