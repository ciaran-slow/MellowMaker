import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';

/**
 * What an open field holds that only its own confirm would otherwise write:
 * - `step` — a step's open edit field ("Edit step 3");
 * - `section` — a section's open rename field ("Section 2 name");
 * - `add-step` / `add-section` — an "Add step" / "New section" field with text
 *   in it (owner decision Q1 on #98). These register only while they hold text,
 *   because empty is their normal state and is never an error.
 */
export type OpenDraftKind = 'step' | 'section' | 'add-step' | 'add-section';

export interface OpenDraft<V = string> {
  readonly kind: OpenDraftKind;
  /** The parent's identity for what this field edits: a step or section id/key. */
  readonly target: string;
  /** The field's accessible name, for the line by the main Save. */
  readonly label: string;
  /**
   * Runs the field's own validator on the text typed *now*. Invalid: shows the
   * row's error exactly as the row's own Save does and returns `undefined`.
   * Valid: clears the error and returns the value its own Save would write —
   * the trimmed text for the pattern forms, a whole step for the guide editor
   * (issue #119), whose rows have four fields.
   */
  check(): V | undefined;
  /** The main Save wrote this value; close the field as its own Save does. */
  close(): void;
}

/** A registered field: read at Save time, so it always sees the latest render. */
interface OpenDraftEntry {
  readonly current: OpenDraft<unknown> | undefined;
}

export interface OpenDraftRegistrar {
  /** Adds an entry; the returned function removes it. */
  register(entry: OpenDraftEntry): () => void;
}

/**
 * The open-drafts registry (issue #98): every field holding typed text that
 * only its own confirm would write registers here while it is open, so the
 * screen's main Save can check and commit it — or stop on it — instead of
 * dropping it silently.
 *
 * The default is a **no-op**, so a row rendered outside a form that owns a
 * registry (an isolated component test) behaves exactly as before. A sibling of
 * the keyboard-growth context in `screenLayout.ts`: architecture §11 sanctions
 * a narrow context for ephemeral cross-component coordination.
 */
export const OpenDraftContext = createContext<OpenDraftRegistrar>({
  register: () => () => {},
});

/**
 * For a field: registers `draft` while it is defined, and unregisters when it
 * becomes `undefined` (the field closed) or the field unmounts — so an entry
 * never outlives its field. `check` and `close` are read from the latest
 * render, so `check` validates the text typed now, not the text at opening.
 *
 * Returns `release()`, for a field's own control that writes or discards its
 * text (its own Save, Add step, Cancel; issue #119). Registration follows the
 * render, so between that control's press and the next render the entry would
 * still offer the old text to a main Save pressed in the same tick. `release()`
 * hides the entry synchronously, at the press, until the next render puts back
 * whatever that render's `draft` is. The pattern forms do not call it yet; their
 * same-tick case is the #98 / #72 row in `docs/runbooks/test-debt.md`.
 */
export function useOpenDraft<V>(draft: OpenDraft<V> | undefined): () => void {
  const { register } = useContext(OpenDraftContext);
  const latest = useRef<OpenDraft<unknown> | undefined>(draft);
  const open = draft !== undefined;

  useEffect(() => {
    latest.current = draft;
  });

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    return register(latest);
  }, [open, register]);

  return useCallback(() => {
    latest.current = undefined;
  }, []);
}

export interface OpenDraftRegistry<V = string> {
  /** The provider value; stable for the registry's lifetime. */
  readonly registrar: OpenDraftRegistrar;
  /** What is open right now, in registration order. */
  openDrafts(): readonly OpenDraft<V>[];
}

/**
 * For a form that owns a main Save. The set lives outside React state, so a
 * field opening or closing never re-renders the form; it is created once per
 * form mount, so it disappears with the form.
 *
 * `V` is what every field in this form's `check()` returns (issue #119): the
 * pattern forms keep the default `string`, the guide editor uses a whole step.
 * The one context carries entries of any value type, so this is the one place
 * an entry is read back as the form's own `V`; a form owns one value type and
 * only its own fields register with its registry.
 */
export function useOpenDraftRegistry<V = string>(): OpenDraftRegistry<V> {
  const [registry] = useState<OpenDraftRegistry<V>>(() => {
    const entries = new Set<OpenDraftEntry>();

    return {
      registrar: {
        register(entry) {
          entries.add(entry);

          return () => {
            entries.delete(entry);
          };
        },
      },
      openDrafts() {
        return [...entries]
          .map((entry) => entry.current as OpenDraft<V> | undefined)
          .filter((draft): draft is OpenDraft<V> => draft !== undefined);
      },
    };
  });

  return registry;
}

/**
 * For a main Save: returns `begin()`, which is `true` for the first activation
 * and `false` for any further activation delivered before the form has
 * re-rendered — a fast double tap reaches the same rendered handler twice, and
 * the second would check, write and close everything again (PR #122 verify,
 * V-D). It re-arms after the next commit, so a Save tapped after the first has
 * settled runs normally. A caller must therefore cause a render on every path
 * after `begin()` returns `true`; each main Save does, by bumping its blocked
 * line's attempt counter.
 */
export function useSaveOnce(): () => boolean {
  const busy = useRef(false);

  useEffect(() => {
    busy.current = false;
  });

  return useCallback(() => {
    if (busy.current) {
      return false;
    }
    busy.current = true;

    return true;
  }, []);
}

/** The key a form's reading order uses for one field. */
export function openDraftKey(kind: OpenDraftKind, target: string): string {
  return `${kind}:${target}`;
}

/**
 * Sorts open fields into the form's reading order, given as `openDraftKey`s. A
 * field the order does not list keeps its place after every listed one, so it
 * is never dropped: the write it reaches refuses an unknown target loudly.
 */
export function orderOpenDrafts<V>(
  drafts: readonly OpenDraft<V>[],
  readingOrder: readonly string[],
): OpenDraft<V>[] {
  const place = new Map(readingOrder.map((key, index) => [key, index]));
  const rank = (draft: OpenDraft<V>) =>
    place.get(openDraftKey(draft.kind, draft.target)) ?? readingOrder.length;

  return drafts
    .map((draft, index) => ({ draft, index }))
    .sort((a, b) => rank(a.draft) - rank(b.draft) || a.index - b.index)
    .map(({ draft }) => draft);
}

/** One checked field: `value` is `undefined` when its validator refused it. */
export interface CheckedDraft<V = string> {
  readonly draft: OpenDraft<V>;
  readonly value: V | undefined;
}

/**
 * Checks **every** open field — never stopping at the first refusal, so each
 * invalid one shows its own error — and returns the results in reading order.
 */
export function checkOpenDrafts<V>(
  registry: OpenDraftRegistry<V>,
  readingOrder: readonly string[],
): readonly CheckedDraft<V>[] {
  return orderOpenDrafts(registry.openDrafts(), readingOrder).map((draft) => ({
    draft,
    value: draft.check(),
  }));
}

/** The labels of the fields that stop the main Save, in reading order. */
export function refusedLabels<V>(checked: readonly CheckedDraft<V>[]): string[] {
  return checked
    .filter((entry) => entry.value === undefined)
    .map((entry) => entry.draft.label);
}

/** The line directly above a main Save that an open field stopped. */
export function openDraftBlockedMessage(labels: readonly string[]): string {
  return `Can't save yet. Fix or cancel: ${labels.join(', ')}.`;
}
