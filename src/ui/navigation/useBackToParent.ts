import { type Href, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { BackHandler } from 'react-native';

/**
 * The one owner of "this screen's parent route" (architecture §10, issue #73).
 *
 * Returns the handler for the screen's on-screen back control, and makes the
 * Android system back gesture/key do exactly the same thing while — and only
 * while — the screen is focused: both call `router.navigate(parent)`, so the two
 * cannot land in different places.
 *
 * Why the listener is focus-scoped, not mount-scoped: every route is a flat,
 * hidden `Tabs` screen that stays mounted after the maker leaves it. A
 * mount-scoped listener on a pattern the maker visited earlier would keep
 * answering system back from every other screen, including the libraries.
 *
 * Why it registers once per focus and reads the latest handler through a ref:
 * `BackHandler` calls listeners newest-first. A `CraftConfirmDialog` opened on
 * this screen registers after the focus did, so it takes system back first and
 * cancels (it cancels itself when the screen blurs, so it is never still open
 * when this listener re-registers on the next focus); re-registering this listener on a re-render (an unstable `parent`
 * object, a new `router`) would move it above the open dialog and steal that
 * press.
 *
 * It must also run before expo-router's own container listener
 * (`build/fork/useBackButton.native.js`), which would otherwise answer
 * `GO_BACK` with the flat `Tabs`' first route, Stitches. It does, because the
 * container registers in its first commit while `DatabaseGate` is still
 * initializing, and every screen focuses in a later commit.
 */
export function useBackToParent(parent: Href): () => void {
  const router = useRouter();

  const goBack = useCallback(() => {
    router.navigate(parent);
  }, [router, parent]);

  const latestGoBack = useRef(goBack);
  useEffect(() => {
    latestGoBack.current = goBack;
  }, [goBack]);

  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener(
        'hardwareBackPress',
        () => {
          latestGoBack.current();

          return true;
        },
      );

      return () => {
        subscription.remove();
      };
    }, []),
  );

  return goBack;
}
