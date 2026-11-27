import { useEffect } from "react";

import { isModKey } from "../../lib/platform";

/** ⌘S (Ctrl+S on Windows) saves the active tab's changes */
export function useSaveShortcut(active: boolean, saveChanges: () => void) {
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (isModKey(event) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        saveChanges();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, saveChanges]);
}
