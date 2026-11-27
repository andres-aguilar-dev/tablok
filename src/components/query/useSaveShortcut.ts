import { useEffect } from "react";

import { isModKey } from "../../lib/platform";

/** Calls `action` on ⌘S (Ctrl+S on Windows), or ⌘⇧S / Ctrl+Shift+S with `shift`, while `active` */
function useModS(active: boolean, shift: boolean, action: () => void) {
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (isModKey(event) && event.shiftKey === shift && event.key.toLowerCase() === "s") {
        event.preventDefault();
        action();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, shift, action]);
}

/** ⌘S (Ctrl+S on Windows) saves the active tab's changes */
export function useSaveShortcut(active: boolean, saveChanges: () => void) {
  useModS(active, false, saveChanges);
}

/** ⌘⇧S (Ctrl+Shift+S on Windows) saves the active tab's SQL as a saved query */
export function useSaveQueryShortcut(active: boolean, saveQuery: () => void) {
  useModS(active, true, saveQuery);
}
