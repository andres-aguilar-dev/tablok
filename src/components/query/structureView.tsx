import { useIsFetching } from "@tanstack/react-query";
import { ArrowRight, Copy, Eye, FileCode2, KeyRound, Link2, ListTree, RefreshCw, Table2 } from "lucide-react";
import type { ReactNode } from "react";
import { errorMessage, type TableDetails } from "../../api/api";

import { keys, queryClient, useDetails } from "../../api/queries";
import { currentLocale, type MessageKey, useT } from "../../i18n";
import { tableDdl } from "../../lib/ddl";
import { formatBytes } from "../../lib/format";
import { copyToClipboard } from "../../stores/feedback";
import { type Tab, useWorkspace } from "../../stores/workspace";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";

function Section({
  icon,
  title,
  count,
  action,
  children,
}: {
  icon: ReactNode;
  title: string;
  count?: number;
  /** At the right end of the header */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-xl border border-line bg-panel">
      <header className="flex h-10 items-center gap-2 border-b border-line px-4 text-[13px] font-semibold">
        <span className="text-muted">{icon}</span>
        {title}
        {count !== undefined && <span className="text-xs font-normal text-faint">{count}</span>}
        {action && <span className="ml-auto">{action}</span>}
      </header>
      <div className="scroll-thin overflow-x-auto">{children}</div>
    </section>
  );
}

const KINDS: Record<string, MessageKey> = {
  table: "query.kindTable",
  view: "query.kindView",
  materialized_view: "query.kindMaterializedView",
};

const th = "h-9 px-4 text-left text-xs font-medium whitespace-nowrap text-muted";
const td = "h-9 px-4 align-middle whitespace-nowrap";

/** Loads the table's details, with the loading and error states the Structure and DDL views share */
function WithDetails({ tab, children }: { tab: Tab; children: (data: TableDetails) => ReactNode }) {
  const t = useT();
  const target = tab.table ? { schema: tab.table.schema, table: tab.table.name } : null;
  const details = useDetails(tab.connectionId, tab.database, target);

  if (details.isLoading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-muted">
        <Spinner /> {t("query.loadingStructure")}
      </div>
    );
  }
  if (details.error || !details.data) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
        <p className="max-w-lg whitespace-pre-wrap text-[13px] text-danger-fg select-text">
          {errorMessage(details.error)}
        </p>
        <Button onClick={() => details.refetch()}>
          <RefreshCw size={14} /> {t("query.retry")}
        </Button>
      </div>
    );
  }
  return children(details.data);
}

export function StructureView({ tab }: { tab: Tab }) {
  return (
    <WithDetails tab={tab}>{(data) => <Structure data={data} onRefresh={() => refetchDetails(tab)} />}</WithDetails>
  );
}

/** The table's CREATE TABLE (rebuilt from its structure), to read or copy */
export function DdlView({ tab }: { tab: Tab }) {
  const t = useT();
  const engine = useWorkspace((s) => s.connections.find((c) => c.id === tab.connectionId)?.engine ?? "postgres");
  return (
    <WithDetails tab={tab}>
      {(data) => {
        const ddl = tableDdl(engine, data);
        return (
          <div className="scroll-thin h-full overflow-y-auto bg-surface">
            <div className="mx-auto flex max-w-6xl flex-col gap-4 p-5">
              <Section
                icon={<FileCode2 size={15} />}
                title={`DDL · ${data.schema}.${data.name}`}
                action={
                  <Button variant="ghost" className="h-7 px-2 text-xs" onClick={() => copyToClipboard(ddl, "DDL")}>
                    <Copy size={13} /> {t("common.copy")}
                  </Button>
                }
              >
                <pre className="px-4 py-3 font-mono text-xs leading-[1.6] whitespace-pre text-syntax-text select-text">
                  {ddl}
                </pre>
                <p className="border-t border-line px-4 py-2 text-[11px] text-faint">{t("query.ddlHint")}</p>
              </Section>
            </div>
          </div>
        );
      }}
    </WithDetails>
  );
}

function refetchDetails(tab: Tab) {
  if (!tab.table) return;
  void queryClient.invalidateQueries({
    queryKey: keys.details(tab.connectionId, tab.database, tab.table.schema, tab.table.name),
  });
}

function Structure({ data, onRefresh }: { data: TableDetails; onRefresh: () => void }) {
  const t = useT();
  const refreshing = useIsFetching({ queryKey: ["details"] }) > 0;
  const isView = data.kind === "view" || data.kind === "materialized_view";

  return (
    <div className="scroll-thin h-full overflow-y-auto bg-surface">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 p-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-lg bg-accent/15 text-accent-text">
              {isView ? <Eye size={20} /> : <Table2 size={20} />}
            </div>
            <div>
              <div className="text-base font-semibold">
                <span className="text-muted">{data.schema}.</span>
                {data.name}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                <Badge tone={isView ? "accent" : "neutral"}>
                  {KINDS[data.kind] ? t(KINDS[data.kind]) : data.kind.replace("_", " ")}
                </Badge>
                <span>
                  {data.columns.length === 1
                    ? t("query.columnsCountOne")
                    : t("query.columnsCountOther", { count: data.columns.length })}
                </span>
                {data.rowEstimate !== null && (
                  <span>· {t("query.rowEstimate", { count: data.rowEstimate.toLocaleString(currentLocale()) })}</span>
                )}
                {data.sizeBytes !== null && data.sizeBytes > 0 && <span>· {formatBytes(data.sizeBytes)}</span>}
              </div>
            </div>
          </div>
          <Button variant="ghost" onClick={onRefresh} disabled={refreshing}>
            {refreshing ? <Spinner /> : <RefreshCw size={14} />} {t("common.refresh")}
          </Button>
        </div>
        {data.comment && (
          <p className="rounded-lg border border-line bg-panel px-4 py-2.5 text-[13px] text-muted select-text">
            {data.comment}
          </p>
        )}

        <Section icon={<ListTree size={15} />} title={t("query.columns")} count={data.columns.length}>
          <table className="w-full text-[13px] select-text">
            <thead className="border-b border-line">
              <tr>
                <th className={`${th} w-10`}>#</th>
                <th className={th}>{t("common.name")}</th>
                <th className={th}>{t("query.colType")}</th>
                <th className={th}>{t("query.colNullable")}</th>
                <th className={th}>{t("query.colDefault")}</th>
                <th className={th}>{t("query.colComment")}</th>
              </tr>
            </thead>
            <tbody>
              {data.columns.map((column, index) => (
                <tr key={column.name} className="border-b border-line/60 last:border-0 hover:bg-fg/[0.03]">
                  <td className={`${td} text-faint`}>{index + 1}</td>
                  <td className={td}>
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      {column.isPrimaryKey && <KeyRound size={13} className="text-key" />}
                      {column.name}
                      {column.isIdentity && <Badge tone="accent">{t("query.identity")}</Badge>}
                      {column.isGenerated && <Badge tone="warn">{t("query.generated")}</Badge>}
                    </span>
                  </td>
                  <td className={`${td} font-mono text-xs text-type`}>{column.dataType}</td>
                  <td className={td}>
                    {column.nullable ? (
                      <span className="text-muted">{t("query.yes")}</span>
                    ) : (
                      <span className="font-medium">{t("query.no")}</span>
                    )}
                  </td>
                  <td className={`${td} max-w-72 truncate font-mono text-xs text-muted`} title={column.default ?? ""}>
                    {column.default ?? <span className="text-faint">—</span>}
                  </td>
                  <td className={`${td} max-w-80 truncate text-muted`} title={column.comment ?? ""}>
                    {column.comment ?? ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>

        {!isView && (
          <div className="grid gap-4 xl:grid-cols-2">
            <Section icon={<KeyRound size={15} />} title={t("query.indexes")} count={data.indexes.length}>
              {data.indexes.length === 0 ? (
                <p className="px-4 py-3 text-[13px] text-faint">{t("query.noIndexes")}</p>
              ) : (
                <table className="w-full text-[13px] select-text">
                  <thead className="border-b border-line">
                    <tr>
                      <th className={th}>{t("common.name")}</th>
                      <th className={th}>{t("query.columns")}</th>
                      <th className={th}>{t("query.colType")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.indexes.map((index) => (
                      <tr
                        key={index.name}
                        className="border-b border-line/60 last:border-0"
                        title={index.definition ?? ""}
                      >
                        <td className={`${td} font-medium`}>{index.name}</td>
                        <td className={`${td} font-mono text-xs`}>{index.columns || "—"}</td>
                        <td className={td}>
                          <span className="flex gap-1">
                            {index.isPrimary && <Badge tone="warn">PK</Badge>}
                            {index.isUnique && !index.isPrimary && <Badge tone="accent">{t("query.unique")}</Badge>}
                            <Badge>{index.method}</Badge>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Section>

            <Section icon={<Link2 size={15} />} title={t("query.foreignKeys")} count={data.foreignKeys.length}>
              {data.foreignKeys.length === 0 ? (
                <p className="px-4 py-3 text-[13px] text-faint">{t("query.noForeignKeys")}</p>
              ) : (
                <table className="w-full text-[13px] select-text">
                  <thead className="border-b border-line">
                    <tr>
                      <th className={th}>{t("query.columns")}</th>
                      <th className={th}>{t("query.references")}</th>
                      <th className={th}>{t("query.onDelete")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.foreignKeys.map((fk) => (
                      <tr
                        key={fk.name}
                        className="border-b border-line/60 last:border-0"
                        title={`${fk.name} · ON UPDATE ${fk.onUpdate}`}
                      >
                        <td className={`${td} font-mono text-xs`}>{fk.columns}</td>
                        <td className={td}>
                          <span className="inline-flex items-center gap-1.5">
                            <ArrowRight size={13} className="text-faint" />
                            <span className="text-muted">{fk.refSchema}.</span>
                            <span className="font-medium">{fk.refTable}</span>
                            <span className="font-mono text-xs text-muted">({fk.refColumns})</span>
                          </span>
                        </td>
                        <td className={`${td} text-xs text-muted`}>{fk.onDelete}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Section>
          </div>
        )}
      </div>
    </div>
  );
}
