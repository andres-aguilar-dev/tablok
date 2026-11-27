import { CircleX, Copy, History, Play, Search, SquarePen, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { api, errorMessage, type HistoryEntry } from "../../api/api";
import { invalidateHistory, useHistory } from "../../api/queries";
import { fullTime, groupByDay, relativeTime } from "../../lib/history";
import { tagOf } from "../../lib/library";
import { confirmDialog, copyToClipboard, toast } from "../../stores/feedback";
import { useLibrary } from "../../stores/library";
import { useWorkspace } from "../../stores/workspace";
import { openContextMenu } from "../shell/contextMenu";
import { IconButton } from "../ui/iconButton";
import { Spinner } from "../ui/spinner";
import { TagDot } from "../ui/tagBadge";

/** Sidebar "History" tab: the queries run from tabs (newest first, by day) */
export function HistoryPanel() {
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  // Searching asks the backend: wait for a pause in typing
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(text.trim()), 150);
    return () => window.clearTimeout(timer);
  }, [text]);

  const history = useHistory(search);
  // "5 min ago" and "Today" move on while the tab stays open, and after every refresh
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const now = Math.max(clock, history.dataUpdatedAt);
  const groups = useMemo(() => groupByDay(history.data ?? [], now), [history.data, now]);
  const empty = history.isSuccess && history.data.length === 0;

  const clear = async () => {
    const ok = await confirmDialog({
      title: "Clear history",
      message: "Delete every query from the history? Saved queries are not affected.",
      confirmLabel: "Clear history",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.clearHistory();
    } catch (error) {
      toast(errorMessage(error), "error");
    }
    void invalidateHistory();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 px-2 pt-2 pb-1">
        <div className="relative min-w-0 flex-1">
          <Search size={13} className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-faint" />
          <input
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => event.key === "Escape" && setText("")}
            placeholder="Search history"
            aria-label="Search history"
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            className="h-7 w-full rounded-md border border-line-strong bg-surface pr-7 pl-7 text-[12.5px] text-fg outline-none placeholder:text-faint focus:border-accent"
          />
          {text && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setText("")}
              className="absolute top-1/2 right-1 flex size-5 -translate-y-1/2 items-center justify-center rounded text-faint hover:text-fg"
            >
              <X size={12} />
            </button>
          )}
        </div>
        <IconButton label="Clear history" className="size-7" onClick={clear} disabled={empty && !search}>
          <Trash2 size={14} />
        </IconButton>
      </div>

      <div className="scroll-thin flex min-h-0 flex-1 flex-col overflow-y-auto px-1.5 pb-2 text-[13px]">
        {history.isLoading && (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-faint">
            <Spinner size={12} /> Loading…
          </div>
        )}
        {history.isError && <div className="px-2 py-4 text-xs text-danger-fg">{errorMessage(history.error)}</div>}
        {empty && (
          <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-xs text-muted">
            <History size={26} className="text-faint" />
            {search ? (
              <span>No queries match “{search}”.</span>
            ) : (
              <span>
                Queries you run from a tab show up here.
                <br />
                The last 100 are kept.
              </span>
            )}
          </div>
        )}
        {groups.map((group) => (
          <section key={group.label} aria-label={group.label}>
            <div className="sticky top-0 z-10 bg-sidebar px-2 pt-2.5 pb-1 text-[11px] font-semibold tracking-wide text-faint uppercase">
              {group.label}
            </div>
            {group.entries.map((entry) => (
              <HistoryItem key={entry.id} entry={entry} now={now} />
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}

function HistoryItem({ entry, now }: { entry: HistoryEntry; now: number }) {
  const connection = useWorkspace((s) => s.connections.find((c) => c.id === entry.connectionId));
  const tag = useLibrary((s) => tagOf(connection, s.tags));
  const { openQuery } = useWorkspace.getState();
  const open = () => openQuery(entry.connectionId, entry.database, entry.sql);
  const runAgain = () => openQuery(entry.connectionId, entry.database, entry.sql, { run: true });
  const remove = async () => {
    try {
      await api.deleteHistoryEntry(entry.id);
    } catch (error) {
      toast(errorMessage(error), "error");
    }
    void invalidateHistory();
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a <button> can't hold the action buttons
    <div
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(event) => event.key === "Enter" && open()}
      onContextMenu={(event) =>
        openContextMenu(event, [
          { label: "Open in editor", icon: <SquarePen size={14} />, onSelect: open },
          { label: "Run again", icon: <Play size={14} />, onSelect: runAgain },
          { label: "Copy", icon: <Copy size={14} />, onSelect: () => copyToClipboard(entry.sql) },
          "separator",
          { label: "Remove from history", icon: <Trash2 size={14} />, onSelect: remove, danger: true },
        ])
      }
      className="group relative mb-0.5 cursor-default rounded-md px-2 py-1.5 outline-none hover:bg-hover focus-visible:bg-hover focus-visible:ring-1 focus-visible:ring-accent focus-visible:ring-inset"
    >
      <div
        className={`line-clamp-2 font-mono text-[11.5px] leading-[1.45] whitespace-pre-wrap [overflow-wrap:anywhere] ${entry.ok ? "text-fg/90" : "text-fg/75"}`}
      >
        {entry.sql}
      </div>
      <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[11px] text-faint">
        {!entry.ok && (
          <span title="Failed" className="flex shrink-0 items-center text-danger">
            <CircleX size={12} aria-label="Failed" />
          </span>
        )}
        {tag && <TagDot color={tag.color} className="size-1.5" />}
        <span className={`min-w-0 truncate ${connection ? "text-muted" : "italic"}`}>
          {connection?.name ?? "Deleted connection"}
          <span className="text-faint"> · {entry.database}</span>
        </span>
        <span className="ml-auto shrink-0 pl-1" title={fullTime(entry.executedAt)}>
          {relativeTime(entry.executedAt, now)}
        </span>
      </div>

      {/* Hover actions, over the end of the SQL */}
      <div
        className="absolute top-1 right-1 hidden items-center rounded-md border border-line bg-raised shadow-sm shadow-shade/30 group-hover:flex group-focus-visible:flex"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <IconButton label="Copy" className="size-6" onClick={() => copyToClipboard(entry.sql)}>
          <Copy size={12.5} />
        </IconButton>
        <IconButton label="Run again" className="size-6" onClick={runAgain}>
          <Play size={12.5} />
        </IconButton>
        <IconButton label="Open in editor" className="size-6" onClick={open}>
          <SquarePen size={12.5} />
        </IconButton>
      </div>
    </div>
  );
}
