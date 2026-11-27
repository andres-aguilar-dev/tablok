import { Bookmark, Copy, Download, Ellipsis, FileCode2, Pencil, Play, SquarePen, Trash2 } from "lucide-react";

import type { ConnectionConfig, SavedQuery } from "../../api/api";
import { useSavedQueries } from "../../api/queries";
import { sqlPreview } from "../../lib/savedQueries";
import { openSaveQueryDialog } from "../../stores/dialogs";
import { copyToClipboard } from "../../stores/feedback";
import { deleteSaved, exportSaved } from "../../stores/savedQueries";
import { useWorkspace } from "../../stores/workspace";
import { type MenuItem, openContextMenu } from "../shell/contextMenu";
import { IconButton } from "../ui/iconButton";
import { useTooltip } from "../ui/tooltip";
import { TreeRow } from "./treeRow";
import { useOpen } from "./treeState";

/** "Saved queries (n)" under an expanded connection, above its databases (only when it has some) */
export function SavedQueriesNode({ connection }: { connection: ConnectionConfig }) {
  const saved = useSavedQueries(connection.id).data ?? [];
  const [open, toggle] = useOpen(`${connection.id}/saved`);
  if (saved.length === 0) return null;

  return (
    <>
      <TreeRow
        depth={1}
        open={open}
        onToggle={() => toggle()}
        icon={<Bookmark size={14} className="text-accent-text" />}
        label={
          <span>
            Saved queries <span className="text-faint">({saved.length})</span>
          </span>
        }
      />
      {open && saved.map((query) => <SavedQueryRow key={query.id} query={query} />)}
    </>
  );
}

function SavedQueryRow({ query }: { query: SavedQuery }) {
  const { openSaved } = useWorkspace.getState();
  const selected = useWorkspace((s) => s.tabs.find((t) => t.id === s.activeTabId)?.savedQueryId === query.id);
  const { handlers, tooltip } = useTooltip(
    <pre className="max-w-[32rem] overflow-hidden font-mono text-[11px] leading-snug">{sqlPreview(query.sql)}</pre>,
  );

  const items = (): MenuItem[] => [
    { label: "Open", icon: <SquarePen size={14} />, onSelect: () => openSaved(query) },
    { label: "Run", icon: <Play size={14} />, onSelect: () => openSaved(query, { run: true }) },
    { label: "Copy SQL", icon: <Copy size={14} />, onSelect: () => copyToClipboard(query.sql) },
    "separator",
    {
      label: "Rename…",
      icon: <Pencil size={14} />,
      onSelect: () => openSaveQueryDialog({ mode: "rename", savedId: query.id }),
    },
    { label: "Export as .sql…", icon: <Download size={14} />, onSelect: () => exportSaved(query) },
    "separator",
    { label: "Delete", icon: <Trash2 size={14} />, danger: true, onSelect: () => deleteSaved(query) },
  ];

  return (
    <>
      <TreeRow
        depth={2}
        leaf
        selected={selected}
        onClick={() => openSaved(query)}
        onContextMenu={(event) => openContextMenu(event, items())}
        rowProps={{
          onMouseEnter: handlers.onMouseEnter,
          onMouseLeave: handlers.onMouseLeave,
          onMouseDown: handlers.onMouseDown,
        }}
        icon={<FileCode2 size={14} className={selected ? "text-selected-fg" : "text-muted"} />}
        label={query.name}
        extra={
          <span
            className="hidden items-center group-hover:flex"
            onClick={(event) => event.stopPropagation()}
            // The buttons have their own tooltips
            onMouseEnter={handlers.onMouseLeave}
          >
            <IconButton label="Run" className="size-6" onClick={() => openSaved(query, { run: true })}>
              <Play size={12.5} />
            </IconButton>
            <IconButton label="Copy SQL" className="size-6" onClick={() => copyToClipboard(query.sql)}>
              <Copy size={12.5} />
            </IconButton>
            <IconButton
              label="More actions"
              aria-haspopup="menu"
              className="size-6"
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                openContextMenu({ clientX: rect.left, clientY: rect.bottom + 4 }, items());
              }}
            >
              <Ellipsis size={13} />
            </IconButton>
          </span>
        }
      />
      {tooltip}
    </>
  );
}
