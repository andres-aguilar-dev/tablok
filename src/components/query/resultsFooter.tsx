import { Check, Lock, Pencil, RotateCcw } from "lucide-react";

import { useT } from "../../i18n";
import { shortcutLabel } from "../../lib/platform";
import type { Tab } from "../../stores/workspace";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";

/** Save / discard actions for pending edits, or why the result can't be edited */
export function ResultsFooter({
  tab,
  editable,
  readonlyReason,
  pending,
  onSave,
  onDiscard,
}: {
  tab: Tab;
  editable: Set<number>;
  readonlyReason: string | null;
  pending: number;
  onSave: () => void;
  onDiscard: () => void;
}) {
  const t = useT();
  const result = tab.result;

  return (
    <div className="flex h-12 shrink-0 items-center gap-2 border-t border-line px-3">
      {pending > 0 ? (
        <>
          <Button variant="primary" onClick={onSave} disabled={tab.saving}>
            {tab.saving ? <Spinner /> : <Check size={15} />} {t("query.saveChanges")}
          </Button>
          <Button onClick={onDiscard} disabled={tab.saving}>
            <RotateCcw size={14} /> {t("query.discard")}
          </Button>
          <span className="ml-1 text-xs text-warn-fg">
            {t(pending === 1 ? "query.unsavedCountOne" : "query.unsavedCountOther", {
              count: pending,
              shortcut: shortcutLabel("S"),
            })}
          </span>
        </>
      ) : result?.kind === "rows" ? (
        readonlyReason ? (
          <span className="flex items-center gap-1.5 text-xs text-faint">
            <Lock size={12} /> {readonlyReason}
          </span>
        ) : editable.size ? (
          <span className="flex items-center gap-1.5 text-xs text-faint">
            <Pencil size={12} /> {t("query.doubleClickToEdit")}
          </span>
        ) : null
      ) : null}
    </div>
  );
}
