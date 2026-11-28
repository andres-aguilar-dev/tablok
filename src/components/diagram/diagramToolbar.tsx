import { ImageDown, Maximize, Network, Redo2, RotateCcw, Undo2, ZoomIn, ZoomOut } from "lucide-react";

import { useT } from "../../i18n";
import { isMac, shortcutLabel } from "../../lib/platform";
import { IconButton } from "../ui/iconButton";
import { Spinner } from "../ui/spinner";

type Action = () => void;

/** The diagram tab's bar: what it shows, undo / redo, zoom, export and reset */
export function DiagramToolbar({
  schema,
  counts,
  history,
  view,
  onExport,
  onReset,
  resetting,
}: {
  schema: string;
  counts: { tables: number; links: number } | null;
  history: { undo: Action; redo: Action; canUndo: boolean; canRedo: boolean };
  view: { zoomIn: Action; zoomOut: Action; fit: Action };
  onExport: Action;
  onReset: Action;
  resetting: boolean;
}) {
  const t = useT();
  const ready = counts !== null;
  return (
    <div className="flex h-12 shrink-0 items-center gap-1 border-b border-line px-3">
      <Network size={15} className="mr-1 text-accent-text" />
      <span className="mr-1 font-medium">{schema}</span>
      {counts && <span className="text-xs text-muted">{t("diagram.summary", counts)}</span>}
      <div className="flex-1" />
      <span className="mr-2 min-w-0 truncate text-xs text-faint">
        {t("diagram.hint", { mod: isMac ? "⌘" : "Ctrl" })}
      </span>
      <IconButton
        label={`${t("diagram.undo")} (${shortcutLabel("Z")})`}
        onClick={history.undo}
        disabled={!history.canUndo}
      >
        <Undo2 size={15} />
      </IconButton>
      <IconButton
        label={`${t("diagram.redo")} (${isMac ? "⌘⇧Z" : shortcutLabel("Y")})`}
        onClick={history.redo}
        disabled={!history.canRedo}
      >
        <Redo2 size={15} />
      </IconButton>
      <span className="mx-1 h-5 w-px bg-line" />
      <IconButton label={t("diagram.zoomOut")} onClick={view.zoomOut} disabled={!ready}>
        <ZoomOut size={15} />
      </IconButton>
      <IconButton label={t("diagram.zoomIn")} onClick={view.zoomIn} disabled={!ready}>
        <ZoomIn size={15} />
      </IconButton>
      <IconButton label={t("diagram.fit")} onClick={view.fit} disabled={!ready}>
        <Maximize size={15} />
      </IconButton>
      <span className="mx-1 h-5 w-px bg-line" />
      <IconButton label={t("diagram.exportSvg")} onClick={onExport} disabled={!ready}>
        <ImageDown size={15} />
      </IconButton>
      <IconButton label={t("diagram.reset")} onClick={onReset} disabled={!ready || resetting}>
        {resetting ? <Spinner size={14} /> : <RotateCcw size={15} />}
      </IconButton>
    </div>
  );
}
