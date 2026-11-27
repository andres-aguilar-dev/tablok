import { PanelLeftOpen, Plus, SquareTerminal, Table2, X } from "lucide-react";

import { tagOf } from "../../lib/library";
import { useLibrary } from "../../stores/library";
import { useSettings } from "../../stores/settings";
import { editCount, useWorkspace } from "../../stores/workspace";
import { Spinner } from "../ui/spinner";
import { openContextMenu } from "./contextMenu";

export function TabBar({ onNewTab }: { onNewTab: () => void }) {
  const tabs = useWorkspace((s) => s.tabs);
  const activeTabId = useWorkspace((s) => s.activeTabId);
  const sidebarHidden = useSettings((s) => s.sidebarHidden);
  const connections = useWorkspace((s) => s.connections);
  const tags = useLibrary((s) => s.tags);
  const { setActive, closeTab } = useWorkspace.getState();

  return (
    <div className="flex h-11 shrink-0 items-end gap-1 border-b border-line bg-sidebar px-2" data-tauri-drag-region>
      <div className="scroll-thin flex min-w-0 items-end gap-1 overflow-x-auto" data-tauri-drag-region>
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          const dirty = editCount(tab) > 0;
          const connection = connections.find((c) => c.id === tab.connectionId);
          const tag = tagOf(connection, tags);
          const where = tab.table ? `${tab.table.schema}.${tab.table.name} · ${tab.database}` : tab.database;
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={active}
              onMouseDown={(event) => {
                // Middle-click closes the tab
                if (event.button === 1) {
                  event.preventDefault();
                  void closeTab(tab.id);
                } else if (event.button === 0) setActive(tab.id);
              }}
              onContextMenu={(event) =>
                openContextMenu(event, [
                  { label: "Close", onSelect: () => closeTab(tab.id) },
                  {
                    label: "Close others",
                    onSelect: async () => {
                      for (const other of useWorkspace.getState().tabs)
                        if (other.id !== tab.id) await closeTab(other.id);
                    },
                  },
                ])
              }
              title={[where, connection?.name, tag?.name].filter(Boolean).join(" · ")}
              className={`group relative flex h-9 max-w-56 min-w-32 shrink-0 items-center gap-2 rounded-t-lg border border-b-0 pr-1.5 pl-3 text-[13px] ${
                active ? "border-line bg-panel text-fg" : "border-transparent text-muted hover:bg-hover hover:text-fg"
              }`}
            >
              {active && <span className="absolute inset-x-3 top-0 h-0.5 rounded-full bg-accent" />}
              {/* Tag of the tab's connection (e.g. red for production) along the bottom edge */}
              {tag && (
                <span
                  className="pointer-events-none absolute inset-x-2 bottom-0 h-[3px] rounded-t-full"
                  style={{ backgroundColor: tag.color }}
                />
              )}
              {tab.status === "running" ? (
                <Spinner size={13} className="text-accent-text" />
              ) : tab.table ? (
                <Table2 size={14} className={active ? "text-accent-text" : ""} />
              ) : (
                <SquareTerminal size={14} className={active ? "text-accent-text" : ""} />
              )}
              <span className="min-w-0 flex-1 truncate">{tab.title}</span>
              <button
                type="button"
                aria-label="Close tab"
                onMouseDown={(event) => event.stopPropagation()}
                onClick={() => closeTab(tab.id)}
                className="flex size-5 items-center justify-center rounded text-faint hover:bg-fg/10 hover:text-fg"
              >
                {dirty ? (
                  <>
                    <span className="size-2 rounded-full bg-warn group-hover:hidden" />
                    <X size={13} className="hidden group-hover:block" />
                  </>
                ) : (
                  <X size={13} className={active ? "" : "opacity-0 group-hover:opacity-100"} />
                )}
              </button>
            </div>
          );
        })}
      </div>
      {sidebarHidden && (
        <button
          type="button"
          title="Show sidebar"
          onClick={() => useSettings.getState().set({ sidebarHidden: false })}
          className="mb-1 flex size-8 shrink-0 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-fg"
        >
          <PanelLeftOpen size={16} />
        </button>
      )}
      <button
        type="button"
        title="New query"
        onClick={onNewTab}
        className="mb-1 flex size-8 shrink-0 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-fg"
      >
        <Plus size={16} />
      </button>
      <div className="h-full flex-1" data-tauri-drag-region />
    </div>
  );
}
