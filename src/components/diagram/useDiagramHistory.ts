import { useCallback, useEffect, useRef, useState } from "react";

import type { DiagramLayout } from "../../lib/diagram";

/** Steps kept to undo */
const HISTORY_LIMIT = 100;
/** Edits of the same kind this close together are one step (e.g. trying header colors) */
const GROUP_WINDOW_MS = 1500;
/** Saved this long after the last edit */
const SAVE_DELAY_MS = 600;

type History = {
  past: DiagramLayout[];
  present: DiagramLayout | undefined;
  future: DiagramLayout[];
  /** Kind and time of the last edit, to group the next one with it */
  last: { group: string; at: number } | null;
};

/**
 * The diagram as the user edits it, with undo / redo. Starts from `loaded` and starts over when a
 * different layout is loaded. Each change is reported with `onChange` at once and saved with
 * `onSave` a moment later (and before the tab goes away).
 */
export function useDiagramHistory(
  loaded: DiagramLayout | undefined,
  onChange: (layout: DiagramLayout) => void,
  onSave: (layout: DiagramLayout) => void,
  /** No edits, undo or redo meanwhile (the diagram is being reset) */
  frozen: boolean,
) {
  const [history, setHistory] = useState<History>({ past: [], present: loaded, future: [], last: null });
  const changed = useRef(false);
  const isFrozen = useRef(frozen);
  isFrozen.current = frozen;

  // A layout from elsewhere (first load, reset, the schema reloaded): a new history. The layouts
  // this hook reports come back here too, and are already the present one.
  if (loaded !== history.present && loaded !== undefined && !changed.current) {
    setHistory({ past: [], present: loaded, future: [], last: null });
  }

  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; layout: DiagramLayout } | null>(null);
  const flush = useCallback(() => {
    if (!pending.current) return;
    clearTimeout(pending.current.timer);
    onSave(pending.current.layout);
    pending.current = null;
  }, [onSave]);
  useEffect(() => flush, [flush]);

  useEffect(() => {
    if (!changed.current || !history.present) return;
    changed.current = false;
    const layout = history.present;
    onChange(layout);
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = { layout, timer: setTimeout(flush, SAVE_DELAY_MS) };
  }, [history.present, onChange, flush]);

  /** A new step, merged into the previous one if it's the same `group` of edit right after it (no group: never) */
  const apply = useCallback((edit: (layout: DiagramLayout) => DiagramLayout, group?: string) => {
    if (isFrozen.current) return;
    setHistory((current) => {
      if (!current.present) return current;
      const next = edit(current.present);
      if (next === current.present) return current;
      changed.current = true;
      const now = Date.now();
      const merge = group !== undefined && current.last?.group === group && now - current.last.at < GROUP_WINDOW_MS;
      const past = merge ? current.past : [...current.past, current.present].slice(-HISTORY_LIMIT);
      return { past, present: next, future: [], last: group === undefined ? null : { group, at: now } };
    });
  }, []);

  const step = useCallback((back: boolean) => {
    if (isFrozen.current) return;
    setHistory((current) => {
      const { past, present, future } = current;
      const target = back ? past[past.length - 1] : future[0];
      if (!present || !target) return current;
      changed.current = true;
      return back
        ? { past: past.slice(0, -1), present: target, future: [present, ...future], last: null }
        : { past: [...past, present], present: target, future: future.slice(1), last: null };
    });
  }, []);

  /** Drops a save still waiting (the diagram is about to be deleted) */
  const discard = useCallback(() => {
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = null;
  }, []);

  return {
    layout: history.present,
    apply,
    discard,
    undo: useCallback(() => step(true), [step]),
    redo: useCallback(() => step(false), [step]),
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
  };
}
