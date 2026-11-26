import { ArrowRight, Eye, KeyRound, Link2, ListTree, RefreshCw, Table2 } from "lucide-react";
import type { ReactNode } from "react";

import { errorMessage } from "../../api/api";
import { useDetails } from "../../api/queries";
import type { Tab } from "../../stores/workspace";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";

function formatBytes(bytes: number) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(value < 10 && unit > 0 ? 1 : 0)} ${units[unit]}`;
}

function Section({
  icon,
  title,
  count,
  children,
}: {
  icon: ReactNode;
  title: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-xl border border-line bg-panel">
      <header className="flex h-10 items-center gap-2 border-b border-line px-4 text-[13px] font-semibold">
        <span className="text-muted">{icon}</span>
        {title}
        <span className="text-xs font-normal text-faint">{count}</span>
      </header>
      <div className="scroll-thin overflow-x-auto">{children}</div>
    </section>
  );
}

const th = "h-9 px-4 text-left text-xs font-medium whitespace-nowrap text-muted";
const td = "h-9 px-4 align-middle whitespace-nowrap";

export function StructureView({ tab }: { tab: Tab }) {
  const target = tab.table ? { schema: tab.table.schema, table: tab.table.name } : null;
  const details = useDetails(tab.connectionId, tab.database, target);

  if (details.isLoading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-muted">
        <Spinner /> Loading structure…
      </div>
    );
  }
  if (details.error || !details.data) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
        <p className="max-w-lg whitespace-pre-wrap text-[13px] text-[#f87171] select-text">
          {errorMessage(details.error)}
        </p>
        <Button onClick={() => details.refetch()}>
          <RefreshCw size={14} /> Retry
        </Button>
      </div>
    );
  }

  const data = details.data;
  const isView = data.kind === "view" || data.kind === "materialized_view";

  return (
    <div className="scroll-thin h-full overflow-y-auto bg-surface">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 p-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-lg bg-accent/15 text-accent">
              {isView ? <Eye size={20} /> : <Table2 size={20} />}
            </div>
            <div>
              <div className="text-base font-semibold">
                <span className="text-muted">{data.schema}.</span>
                {data.name}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                <Badge tone={isView ? "accent" : "neutral"}>{data.kind.replace("_", " ")}</Badge>
                <span>{data.columns.length} columns</span>
                {data.rowEstimate !== null && <span>· ~{data.rowEstimate.toLocaleString("en-US")} rows</span>}
                {data.sizeBytes !== null && data.sizeBytes > 0 && <span>· {formatBytes(data.sizeBytes)}</span>}
              </div>
            </div>
          </div>
          <Button variant="ghost" onClick={() => details.refetch()} disabled={details.isFetching}>
            {details.isFetching ? <Spinner /> : <RefreshCw size={14} />} Refresh
          </Button>
        </div>
        {data.comment && (
          <p className="rounded-lg border border-line bg-panel px-4 py-2.5 text-[13px] text-muted select-text">
            {data.comment}
          </p>
        )}

        <Section icon={<ListTree size={15} />} title="Columns" count={data.columns.length}>
          <table className="w-full text-[13px] select-text">
            <thead className="border-b border-line">
              <tr>
                <th className={`${th} w-10`}>#</th>
                <th className={th}>Name</th>
                <th className={th}>Type</th>
                <th className={th}>Nullable</th>
                <th className={th}>Default</th>
                <th className={th}>Comment</th>
              </tr>
            </thead>
            <tbody>
              {data.columns.map((column, index) => (
                <tr key={column.name} className="border-b border-line/60 last:border-0 hover:bg-white/[0.02]">
                  <td className={`${td} text-faint`}>{index + 1}</td>
                  <td className={td}>
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      {column.isPrimaryKey && <KeyRound size={13} className="text-[#f5b84c]" />}
                      {column.name}
                      {column.isIdentity && <Badge tone="accent">identity</Badge>}
                      {column.isGenerated && <Badge tone="warn">generated</Badge>}
                    </span>
                  </td>
                  <td className={`${td} font-mono text-xs text-[#c792ea]`}>{column.dataType}</td>
                  <td className={td}>
                    {column.nullable ? (
                      <span className="text-muted">yes</span>
                    ) : (
                      <span className="font-medium">no</span>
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
            <Section icon={<KeyRound size={15} />} title="Indexes" count={data.indexes.length}>
              {data.indexes.length === 0 ? (
                <p className="px-4 py-3 text-[13px] text-faint">No indexes</p>
              ) : (
                <table className="w-full text-[13px] select-text">
                  <thead className="border-b border-line">
                    <tr>
                      <th className={th}>Name</th>
                      <th className={th}>Columns</th>
                      <th className={th}>Type</th>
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
                            {index.isUnique && !index.isPrimary && <Badge tone="accent">unique</Badge>}
                            <Badge>{index.method}</Badge>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Section>

            <Section icon={<Link2 size={15} />} title="Foreign keys" count={data.foreignKeys.length}>
              {data.foreignKeys.length === 0 ? (
                <p className="px-4 py-3 text-[13px] text-faint">No foreign keys</p>
              ) : (
                <table className="w-full text-[13px] select-text">
                  <thead className="border-b border-line">
                    <tr>
                      <th className={th}>Columns</th>
                      <th className={th}>References</th>
                      <th className={th}>On delete</th>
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
