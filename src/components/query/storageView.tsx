import { HardDrive, RefreshCw } from "lucide-react";

import type { TableStorage } from "../../api/api";
import { useTableStorage } from "../../api/queries";
import { currentLocale, type MessageKey, useT } from "../../i18n";
import { formatBytes } from "../../lib/format";
import type { Tab } from "../../stores/workspace";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";

/** Parts of the total, in the bar and the cards (each with its color) */
const PARTS: { key: "data" | "indexes" | "external"; label: MessageKey; hint: MessageKey; color: string }[] = [
  { key: "data", label: "query.storageData", hint: "query.storageDataHint", color: "bg-accent" },
  { key: "indexes", label: "query.storageIndexes", hint: "query.storageIndexesHint", color: "bg-type" },
  { key: "external", label: "query.storageExternal", hint: "query.storageExternalHint", color: "bg-ok" },
];

/**
 * How much a table takes on disk: total, rows, indexes and out-of-row values, and each index.
 * When the server doesn't tell (permissions, an engine without the stats…) it just says so.
 */
export function StorageView({ tab }: { tab: Tab }) {
  const t = useT();
  const table = tab.table;
  const storage = useTableStorage(tab.connectionId, tab.database, table?.schema ?? "", table?.name ?? "");

  if (storage.isLoading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-muted">
        <Spinner /> {t("query.storageLoading")}
      </div>
    );
  }
  const data = storage.data;
  if (!table || !data || data.total === null) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-muted">
        {t("query.storageUnavailable")}
      </div>
    );
  }
  return (
    <Storage
      name={`${table.schema}.${table.name}`}
      data={data}
      refreshing={storage.isFetching}
      onRefresh={() => storage.refetch()}
    />
  );
}

function Storage({
  name,
  data,
  refreshing,
  onRefresh,
}: {
  name: string;
  data: TableStorage;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const t = useT();
  const total = data.total ?? 0;
  const parts = PARTS.filter((part) => data[part.key] !== null);
  const share = (bytes: number) => (total > 0 ? Math.max(0, Math.min(100, (bytes / total) * 100)) : 0);
  const biggestIndex = data.indexSizes[0]?.bytes ?? 0;

  return (
    <div className="scroll-thin h-full overflow-y-auto bg-surface">
      <div className="mx-auto flex max-w-4xl flex-col gap-4 p-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-lg bg-accent/15 text-accent-text">
              <HardDrive size={20} />
            </div>
            <div>
              <div className="text-xs text-muted">{t("query.storageTotal", { table: name })}</div>
              <div className="text-2xl font-semibold tabular-nums">{formatBytes(total)}</div>
            </div>
          </div>
          <Button variant="ghost" onClick={onRefresh} disabled={refreshing}>
            {refreshing ? <Spinner /> : <RefreshCw size={14} />} {t("common.refresh")}
          </Button>
        </div>

        {/* How the total splits, as one bar */}
        {total > 0 && (
          <div className="flex h-2.5 overflow-hidden rounded-full bg-line">
            {parts.map((part) => (
              <span key={part.key} className={part.color} style={{ width: `${share(data[part.key] ?? 0)}%` }} />
            ))}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {parts.map((part) => (
            <div key={part.key} className="rounded-xl border border-line bg-panel px-4 py-3" title={t(part.hint)}>
              <div className="flex items-center gap-1.5 text-xs text-muted">
                <span className={`size-2 rounded-full ${part.color}`} /> {t(part.label)}
              </div>
              <div className="mt-1 text-lg font-semibold tabular-nums">{formatBytes(data[part.key] ?? 0)}</div>
              <div className="text-[11px] text-faint tabular-nums">
                {t("query.storageShare", { share: Math.round(share(data[part.key] ?? 0)) })}
              </div>
            </div>
          ))}
          {data.rows !== null && (
            <div className="rounded-xl border border-line bg-panel px-4 py-3">
              <div className="text-xs text-muted">{t("query.storageRows")}</div>
              <div className="mt-1 text-lg font-semibold tabular-nums">{data.rows.toLocaleString(currentLocale())}</div>
              {data.rows > 0 && (
                <div className="text-[11px] text-faint tabular-nums">
                  {t("query.storagePerRow", { size: formatBytes(total / data.rows) })}
                </div>
              )}
            </div>
          )}
        </div>

        {data.indexSizes.length > 0 && (
          <section className="overflow-hidden rounded-xl border border-line bg-panel">
            <header className="flex h-10 items-center gap-2 border-b border-line px-4 text-[13px] font-semibold">
              {t("query.storageEachIndex")}
              <span className="text-xs font-normal text-faint">{data.indexSizes.length}</span>
            </header>
            <ul>
              {data.indexSizes.map((index) => (
                <li
                  key={index.name}
                  className="flex items-center gap-3 border-b border-line/60 px-4 py-2 last:border-0"
                >
                  <span className="min-w-0 flex-1 truncate font-mono text-xs select-text" title={index.name}>
                    {index.name}
                  </span>
                  <span className="hidden h-1.5 w-40 overflow-hidden rounded-full bg-line sm:block">
                    <span
                      className="block h-full rounded-full bg-type"
                      style={{ width: `${biggestIndex > 0 ? (index.bytes / biggestIndex) * 100 : 0}%` }}
                    />
                  </span>
                  <span className="w-20 shrink-0 text-right text-xs tabular-nums">{formatBytes(index.bytes)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
