import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { format as formatSql } from "sql-formatter";
import {
  AlignLeft,
  Check,
  ChevronDown,
  CircleAlert,
  FileSpreadsheet,
  Info,
  Lock,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Sheet,
  Square,
  X,
} from "lucide-react";

import { api, errorMessage, type Cell, type TableDetails } from "../lib/api";
import { buildChanges, editability, editTarget } from "../lib/editing";
import { confirmDialog, toast } from "../lib/feedback";
import { keys, queryClient, useDetails } from "../lib/queries";
import { tableQuery } from "../lib/sql";
import { editCount, MAX_ROWS, useWorkspace, type Tab } from "../lib/workspace";
import { openContextMenu } from "./ContextMenu";
import { EngineIcon } from "./EngineIcon";
import { ResultsGrid } from "./ResultsGrid";
import { SqlEditor, type SqlEditorHandle } from "./SqlEditor";
import { StructureView } from "./StructureView";
import { Button, IconButton, Spinner } from "./ui";

const EMPTY = new Set<number>();

export function QueryTab({ tab, active }: { tab: Tab; active: boolean }) {
  const connection = useWorkspace((s) => s.connections.find((c) => c.id === tab.connectionId));
  const { run, cancel, updateTab, setEdit, discard, save } = useWorkspace.getState();
  const editor = useRef<SqlEditorHandle>(null);
  const [filter, setFilter] = useState("");
  const engine = connection?.engine ?? "postgres";
  const running = tab.status === "running";
  const pending = editCount(tab);

  const target = useMemo(
    () => editTarget(tab.result, tab.table ? { schema: tab.table.schema, table: tab.table.name } : undefined),
    [tab.result, tab.table],
  );
  const details = useDetails(tab.connectionId, tab.database, target);
  const edit = useMemo(() => editability(tab.result, engine, target, details.data), [tab.result, engine, target, details.data]);
  const keyColumns = useMemo(() => new Set(edit.editable ? edit.keys.map((k) => k.index) : []), [edit]);

  /** Antes de cambiar de página o volver a ejecutar, no perder ediciones sin querer */
  const confirmDiscard = useCallback(async () => {
    const current = useWorkspace.getState().tabs.find((t) => t.id === tab.id);
    if (!current || editCount(current) === 0) return true;
    return confirmDialog({
      title: "Cambios sin guardar",
      message: `Hay ${editCount(current)} cambio(s) sin guardar que se van a perder.`,
      confirmLabel: "Descartar y continuar",
      danger: true,
    });
  }, [tab.id]);

  const execute = useCallback(
    async (whole = false) => {
      if (!(await confirmDiscard())) return;
      const sql = whole ? tab.sql : (editor.current?.runnableText() ?? tab.sql);
      setFilter("");
      void run(tab.id, { sql });
    },
    [confirmDiscard, run, tab.id, tab.sql],
  );

  const rerun = async () => {
    if (!(await confirmDiscard())) return;
    void run(tab.id, { sql: tab.executedSql });
  };

  const saveChanges = useCallback(() => {
    if (!edit.editable || !tab.result || editCount(tab) === 0 || tab.saving) return;
    void save(tab.id, edit.target, buildChanges(tab.result, tab.edits, edit.keys));
  }, [edit, tab, save]);

  // ⌘S guarda los cambios de la pestaña activa
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        saveChanges();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, saveChanges]);

  // Tablas y columnas conocidas para el autocompletado (lo que ya se cargó en el árbol)
  const completion = useMemo(() => {
    const schema: Record<string, string[]> = {};
    for (const [key, objects] of queryClient.getQueriesData<{ name: string }[]>({ queryKey: ["objects", tab.connectionId, tab.database] })) {
      const schemaName = key[3] as string;
      for (const object of objects ?? []) {
        const columns =
          queryClient
            .getQueryData<TableDetails>(keys.details(tab.connectionId, tab.database, schemaName, object.name))
            ?.columns.map((c) => c.name) ?? [];
        schema[`${schemaName}.${object.name}`] = columns;
      }
    }
    return schema;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.connectionId, tab.database, tab.result, details.data]);
  const defaultSchema = engine === "postgres" ? "public" : "dbo";

  const format = () => {
    try {
      updateTab(tab.id, { sql: formatSql(tab.sql, { language: engine === "postgres" ? "postgresql" : "transactsql", keywordCase: "upper" }) });
    } catch {
      // SQL que el formateador no entiende: se deja como está
    }
  };

  const chooseConnection = (event: React.MouseEvent) => {
    const { connections } = useWorkspace.getState();
    openContextMenu(
      { clientX: event.currentTarget.getBoundingClientRect().left, clientY: event.currentTarget.getBoundingClientRect().bottom + 4 },
      connections.flatMap((c) => {
        const databases = queryClient.getQueryData<string[]>(keys.databases(c.id)) ?? [c.database || (c.engine === "postgres" ? "postgres" : "master")];
        return databases.map((database) => ({
          label: `${c.name} · ${database}`,
          icon: <EngineIcon engine={c.engine} size={13} />,
          onSelect: () => updateTab(tab.id, { connectionId: c.id, database, result: undefined, edits: {}, status: "idle" as const }),
        }));
      }),
    );
  };

  return (
    <div className="flex h-full flex-col bg-panel">
      {/* Barra de herramientas */}
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
        {tab.view === "data" && (
          <>
            <div className="flex">
              <Button variant="primary" className="rounded-r-none pl-2.5" onClick={() => execute()} disabled={running} title="Ejecutar (⌘↵)">
                <Play size={14} fill="currentColor" /> Ejecutar
              </Button>
              <Button
                variant="primary"
                className="rounded-l-none border-l border-black/20 px-1.5"
                disabled={running}
                onClick={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  openContextMenu({ clientX: rect.left - 150, clientY: rect.bottom + 4 }, [
                    { label: "Ejecutar todo el editor", icon: <Play size={13} />, onSelect: () => execute(true) },
                    { label: "Formatear SQL", icon: <AlignLeft size={13} />, onSelect: format },
                  ]);
                }}
              >
                <ChevronDown size={14} />
              </Button>
            </div>
            <IconButton label="Detener" disabled={!running} onClick={() => cancel(tab.id)} className={running ? "text-danger hover:text-danger" : ""}>
              <Square size={14} fill="currentColor" />
            </IconButton>

            <div className="mx-1 h-5 w-px bg-line" />
            <IconButton label="Formatear SQL" onClick={format}>
              <AlignLeft size={15} />
            </IconButton>
            {tab.table && (
              <IconButton
                label="Restaurar consulta por defecto"
                onClick={() => updateTab(tab.id, { sql: tableQuery(engine, tab.table!.schema, tab.table!.name, details.data) })}
              >
                <RotateCcw size={15} />
              </IconButton>
            )}
          </>
        )}

        <div className="flex-1" />

        {tab.table && (
          <div className="flex h-8 rounded-md border border-line-strong bg-surface p-0.5">
            {(["data", "structure"] as const).map((view) => (
              <button
                key={view}
                type="button"
                onClick={() => {
                  updateTab(tab.id, { view });
                  if (view === "data" && tab.status === "idle") void run(tab.id);
                }}
                className={`rounded px-3 text-xs font-medium transition-colors ${tab.view === view ? "bg-raised text-fg shadow" : "text-muted hover:text-fg"}`}
              >
                {view === "data" ? "Datos" : "Estructura"}
              </button>
            ))}
          </div>
        )}

        <button
          type="button"
          onClick={tab.table ? undefined : chooseConnection}
          className={`flex h-8 max-w-72 items-center gap-2 rounded-md border border-line-strong bg-surface px-2.5 text-[13px] ${tab.table ? "" : "hover:bg-hover"}`}
          title={tab.table ? "Conexión de la tabla" : "Cambiar conexión"}
        >
          <span className="size-2 shrink-0 rounded-full bg-ok" />
          <span className="truncate">
            {connection?.name ?? "Sin conexión"} <span className="text-muted">· {tab.database}</span>
          </span>
          {!tab.table && <ChevronDown size={14} className="shrink-0 text-muted" />}
        </button>
      </div>

      {tab.view === "structure" && tab.table ? (
        <div className="min-h-0 flex-1">
          <StructureView tab={tab} />
        </div>
      ) : (
        <Group orientation="vertical" className="min-h-0 flex-1">
          <Panel defaultSize="34%" minSize={80}>
            <div className="h-full overflow-hidden">
              <SqlEditor
                ref={editor}
                value={tab.sql}
                onChange={(sql) => updateTab(tab.id, { sql })}
                onRun={() => execute()}
                engine={engine}
                schema={completion}
                defaultSchema={defaultSchema}
              />
            </div>
          </Panel>
          <Separator className="h-px" />
          <Panel minSize={120}>
            <ResultsPanel
              tab={tab}
              filter={filter}
              setFilter={setFilter}
              editable={edit.editable ? edit.columns : EMPTY}
              keyColumns={keyColumns}
              readonlyReason={edit.editable ? null : edit.reason}
              pending={pending}
              onEdit={(row, col, value) => setEdit(tab.id, row, col, value)}
              onSave={saveChanges}
              onDiscard={() => discard(tab.id)}
              onRefresh={rerun}
            />
          </Panel>
        </Group>
      )}
    </div>
  );
}

function ResultsPanel({
  tab,
  filter,
  setFilter,
  editable,
  keyColumns,
  readonlyReason,
  pending,
  onEdit,
  onSave,
  onDiscard,
  onRefresh,
}: {
  tab: Tab;
  filter: string;
  setFilter: (value: string) => void;
  editable: Set<number>;
  keyColumns: Set<number>;
  readonlyReason: string | null;
  pending: number;
  onEdit: (row: number, col: number, value: Cell | undefined) => void;
  onSave: () => void;
  onDiscard: () => void;
  onRefresh: () => void;
}) {
  const { updateTab } = useWorkspace.getState();
  const result = tab.result;
  const running = tab.status === "running";
  const filterInput = useRef<HTMLInputElement>(null);
  const errors = tab.log.filter((entry) => entry.kind === "error").length;
  const lastIsError = tab.status === "error";
  const [exporting, setExporting] = useState(false);

  /** Exporta todas las filas traídas (sin el filtro de búsqueda) a un .xlsx plano */
  const exportExcel = async () => {
    if (result?.kind !== "rows") return;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}`;
    setExporting(true);
    try {
      const path = await api.exportXlsx({
        fileName: `${tab.table?.name ?? "resultado"}_${stamp}`,
        columns: result.columns.map((c) => ({ name: c.name, numeric: c.category === "number" })),
        rows: result.rows,
      });
      if (path) toast(`Excel guardado: ${path}`, "success");
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex h-full flex-col bg-panel">
      <div className="flex h-10 shrink-0 items-end gap-1 border-b border-line px-3">
        {(["results", "messages"] as const).map((panel) => (
          <button
            key={panel}
            type="button"
            onClick={() => updateTab(tab.id, { panel })}
            className={`-mb-px flex h-9 items-center gap-1.5 border-b-2 px-3 text-[13px] font-medium transition-colors ${
              tab.panel === panel ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg"
            }`}
          >
            {panel === "results" ? "Resultados" : "Mensajes"}
            {panel === "messages" && lastIsError && <span className="size-1.5 rounded-full bg-danger" />}
            {panel === "messages" && !lastIsError && errors === 0 && tab.log.length > 0 && <span className="text-xs text-faint">{tab.log.length}</span>}
          </button>
        ))}
      </div>

      {tab.panel === "messages" ? (
        <Messages tab={tab} />
      ) : (
        <>
          <div className="flex h-11 shrink-0 items-center gap-3 border-b border-line px-3">
            <Sheet size={16} className="text-accent" />
            {result?.kind === "rows" ? (
              <span className="text-[13px]">
                {result.rows.length.toLocaleString("es")} filas{" "}
                <span className="text-faint">({(result.elapsedMs / 1000).toFixed(3)} s)</span>
              </span>
            ) : (
              <span className="text-[13px] text-muted">{running ? "Ejecutando…" : "Sin resultados"}</span>
            )}
            {result?.kind === "rows" && result.hasMore && (
              <span className="flex items-center gap-1.5 text-xs text-[#fbbf24]" title="Agrega LIMIT / TOP a la consulta para traer menos filas">
                <CircleAlert size={13} /> Se muestran solo las primeras {MAX_ROWS.toLocaleString("es")} filas
              </span>
            )}
            {running && <Spinner className="text-accent" />}
            <div className="flex-1" />
            {result?.kind === "rows" && (
              <div className="flex h-8 w-60 items-center gap-1.5 rounded-md border border-line-strong bg-surface px-2 focus-within:border-accent">
                <Search size={13} className="shrink-0 text-faint" />
                <input
                  ref={filterInput}
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Buscar en resultados…"
                  spellCheck={false}
                  className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-faint"
                />
                {filter && (
                  <button
                    type="button"
                    title="Limpiar"
                    onClick={() => {
                      setFilter("");
                      filterInput.current?.focus();
                    }}
                    className="text-faint hover:text-fg"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            )}
            {result?.kind === "rows" && result.columns.length > 0 && (
              <IconButton label="Descargar como Excel" onClick={exportExcel} disabled={running || exporting}>
                {exporting ? <Spinner /> : <FileSpreadsheet size={15} />}
              </IconButton>
            )}
            <IconButton label="Volver a ejecutar" onClick={onRefresh} disabled={running || !tab.executedSql}>
              <RefreshCw size={15} />
            </IconButton>
          </div>

          <div className={`relative min-h-0 flex-1 ${running ? "opacity-60" : ""}`}>
            {result?.kind === "rows" ? (
              result.columns.length ? (
                <ResultsGrid
                  result={result}
                  edits={tab.edits}
                  editable={editable}
                  keyColumns={keyColumns}
                  filter={filter}
                  startIndex={1}
                  onEdit={onEdit}
                />
              ) : (
                <Empty text="La consulta no devolvió columnas" />
              )
            ) : (
              !running && <Empty text={tab.status === "idle" ? "Ejecuta una consulta con ⌘↵" : "La consulta no devolvió filas. Mira la pestaña Mensajes."} />
            )}
          </div>

          <div className="flex h-12 shrink-0 items-center gap-2 border-t border-line px-3">
            {pending > 0 ? (
              <>
                <Button variant="primary" onClick={onSave} disabled={tab.saving}>
                  {tab.saving ? <Spinner /> : <Check size={15} />} Guardar cambios
                </Button>
                <Button onClick={onDiscard} disabled={tab.saving}>
                  <RotateCcw size={14} /> Descartar
                </Button>
                <span className="ml-1 text-xs text-[#fbbf24]">{pending} cambio(s) sin guardar · ⌘S</span>
              </>
            ) : result?.kind === "rows" ? (
              readonlyReason ? (
                <span className="flex items-center gap-1.5 text-xs text-faint">
                  <Lock size={12} /> {readonlyReason}
                </span>
              ) : editable.size ? (
                <span className="flex items-center gap-1.5 text-xs text-faint">
                  <Pencil size={12} /> Doble clic en una celda para editar
                </span>
              ) : null
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="flex h-full items-center justify-center text-[13px] text-faint">{text}</div>;
}

function Messages({ tab }: { tab: Tab }) {
  const end = useRef<HTMLDivElement>(null);
  // Con llaves: en los navegadores nuevos scrollIntoView devuelve una Promise y useEffect no la acepta
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [tab.log.length]);

  if (!tab.log.length) return <Empty text="Sin mensajes" />;
  return (
    <div className="scroll-thin min-h-0 flex-1 overflow-y-auto bg-surface px-3 py-2 font-mono text-[12.5px] select-text">
      {tab.log.map((entry, index) => (
        <div key={index} className={`flex gap-3 border-b border-line/50 py-1.5 last:border-0 ${entry.kind === "error" ? "text-[#fca5a5]" : "text-fg/85"}`}>
          <span className="shrink-0 text-faint">{new Date(entry.at).toLocaleTimeString("es")}</span>
          {entry.kind === "error" ? <CircleAlert size={14} className="mt-0.5 shrink-0" /> : <Info size={14} className="mt-0.5 shrink-0 text-faint" />}
          <span className="whitespace-pre-wrap break-words">{entry.text}</span>
        </div>
      ))}
      <div ref={end} />
    </div>
  );
}
