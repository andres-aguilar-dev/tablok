import { useQuery } from "@tanstack/react-query";
import { Palette, RefreshCw, RotateCcw, SquareTerminal } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { api, errorMessage, type SchemaGraph } from "../../api/api";
import { keys, queryClient, withPassword } from "../../api/queries";
import { useT } from "../../i18n";
import { useResolvedTheme } from "../../lib/appearance";
import {
  BOX,
  boundsOf,
  boxFont,
  type DiagramLayout,
  EngineError,
  layoutDiagram,
  type Measure,
  type Point,
} from "../../lib/diagram";
import { colorTable, docOf, isDoc, moveTable, previewLinks, restoreLayout } from "../../lib/diagramEdit";
import { diagramSvg } from "../../lib/diagramSvg";
import { isOnlyModKey, isWindows, safeFileName } from "../../lib/platform";
import { confirmDialog, toast, useConfirm } from "../../stores/feedback";
import { defaultTableQuery, useSettings } from "../../stores/settings";
import { useWorkspace } from "../../stores/workspace";
import { openContextMenu } from "../shell/contextMenu";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { ColorPopover } from "./colorPopover";
import { DiagramCanvas } from "./diagramCanvas";
import { DiagramToolbar } from "./diagramToolbar";
import type { MoveRequest, MoveResult } from "./moveWorker";
import { readTheme } from "./paintDiagram";
import { useDiagramHistory } from "./useDiagramHistory";
import { useDiagramView } from "./useDiagramView";

/** Average width of a character, in ems, if the text can't be measured */
const FALLBACK_CHAR_WIDTH = 0.6;

/** Text widths in the UI font, so the boxes are sized as they render */
function createMeasure(): Measure {
  const context = document.createElement("canvas").getContext("2d");
  const family = getComputedStyle(document.body).fontFamily;
  return (text, bold) => {
    if (!context) return text.length * BOX.fontSize * FALLBACK_CHAR_WIDTH;
    context.font = boxFont(bold, family);
    return context.measureText(text).width;
  };
}

let mover: Worker | undefined;
let moves = 0;

/** A dropped table moved and its lines routed in a worker (here if workers fail); null if it didn't move */
function moveInWorker(graph: SchemaGraph, layout: DiagramLayout, name: string, at: Point) {
  return new Promise<DiagramLayout | null>((resolve, reject) => {
    mover ??= new Worker(new URL("./moveWorker.ts", import.meta.url), { type: "module" });
    const id = ++moves;
    const worker = mover;
    const onMessage = ({ data }: MessageEvent<MoveResult>) => {
      if (data.id !== id) return;
      worker.removeEventListener("message", onMessage);
      resolve(data.layout);
    };
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", reject, { once: true });
    worker.postMessage({ id, graph, layout, name, at } satisfies MoveRequest);
  })
    .catch(() => {
      const moved = moveTable(graph, layout, name, at);
      return moved === layout ? null : moved;
    })
    .then((moved) => moved && unchangedKept(layout, moved));
}

/** The worker's copy with the tables and lines that didn't change kept as they were: painting caches by them */
function unchangedKept(before: DiagramLayout, after: DiagramLayout): DiagramLayout {
  const tables = after.tables.map((table, i) => {
    const old = before.tables[i];
    return old?.name === table.name && old.x === table.x && old.y === table.y && old.color === table.color
      ? old
      : table;
  });
  const lines = new Map(before.links.map((link) => [link.id, link]));
  const links = after.links.map((link) => {
    const old = lines.get(link.id);
    return old && JSON.stringify(old.points) === JSON.stringify(link.points) ? old : link;
  });
  return { tables, links };
}

type Loaded = { graph: SchemaGraph; layout: DiagramLayout; loadId: number };
let loads = 0;

/**
 * The schema and its diagram: the one open (reloaded after DDL or a refresh: as it was, undo
 * included, if the schema didn't change), else the saved one, else laid out from scratch
 */
async function loadDiagram(
  connectionId: string,
  database: string,
  schema: string,
  open: () => Loaded | undefined,
): Promise<Loaded> {
  const graph = await withPassword(connectionId, () => api.schemaGraph(connectionId, database, schema));
  const measure = createMeasure();
  // Read after the schema arrives: edits made meanwhile are kept
  const current = open();
  if (current) {
    if (JSON.stringify(current.graph) === JSON.stringify(graph)) return current;
    return { graph, layout: restoreLayout(graph, measure, docOf(current.layout)), loadId: current.loadId };
  }
  const saved = await withPassword(connectionId, () => api.getDiagram(connectionId, database, schema));
  let doc: unknown = null;
  try {
    doc = saved && JSON.parse(saved);
  } catch {
    // Unreadable: laid out again
  }
  const layout = isDoc(doc) ? restoreLayout(graph, measure, doc) : await layoutDiagram(graph, measure);
  return { graph, layout, loadId: ++loads };
}

/**
 * The diagram of a schema on an endless canvas. Tables can be dragged (their lines are routed again)
 * and their headers colored; a click on a header highlights its relations. Every edit can be undone
 * and is saved, one diagram per schema. Loads once shown.
 */
export function DiagramTab({
  connectionId,
  database,
  schema,
  active,
}: {
  connectionId: string;
  database: string;
  schema: string;
  active: boolean;
}) {
  const t = useT();
  const queryKey = useMemo(() => keys.schemaGraph(connectionId, database, schema), [connectionId, database, schema]);
  const diagram = useQuery({
    queryKey,
    queryFn: () => loadDiagram(connectionId, database, schema, () => queryClient.getQueryData<Loaded>(queryKey)),
    enabled: active,
    // Kept as given: the history tells its own layouts apart from a newly loaded one by identity,
    // which structural sharing would break (it rebuilds the changed objects)
    structuralSharing: false,
  });
  const graph = diagram.data?.graph;

  // Every edit goes to the cache at once (a reopened tab shows it) and to tablok.db a moment later
  const onChange = useCallback(
    (layout: DiagramLayout) => queryClient.setQueryData<Loaded>(queryKey, (data) => data && { ...data, layout }),
    [queryKey],
  );
  const onSave = useCallback(
    (layout: DiagramLayout) =>
      void api
        .saveDiagram(connectionId, database, schema, JSON.stringify(docOf(layout)))
        .catch((error) => toast(errorMessage(error), "error")),
    [connectionId, database, schema],
  );
  const [resetting, setResetting] = useState(false);
  const history = useDiagramHistory(diagram.data?.layout, onChange, onSave, resetting);
  const { layout, apply, undo, redo } = history;
  // For callbacks that shouldn't change with every edit (they'd redraw every table)
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const view = useDiagramView();
  const { canvasRef, fitView, zoomIn, zoomOut } = view;
  const [selected, setSelected] = useState<string | null>(null);
  const [colorFor, setColorFor] = useState<{ name: string; anchor: DOMRect } | null>(null);
  // The theme's colors, read again when the theme or the accent changes (applied before this renders)
  const resolvedTheme = useResolvedTheme((s) => s.theme);
  const accent = useSettings((s) => s.accent);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the CSS variables change with them
  const theme = useMemo(readTheme, [resolvedTheme, accent]);

  const preview = useCallback(
    (name: string, at: Point) => (graph && layoutRef.current ? previewLinks(graph, layoutRef.current, name, at) : []),
    [graph],
  );
  // The dropped table stays where it was dropped (its lines as elbows) while a worker routes them
  const onDrop = useCallback(
    (name: string, at: Point, done: () => void) => {
      const current = layoutRef.current;
      if (!graph || !current) return done();
      void moveInWorker(graph, current, name, at).then((moved) => {
        // The new layout is in place before the dropped table stops being drawn on its own: no frame
        // shows it back where it was. Dropped if something else changed the diagram meanwhile.
        flushSync(() => {
          if (moved && layoutRef.current === current) apply(() => moved);
        });
        done();
      });
    },
    [graph, apply],
  );

  const fit = useCallback(() => layout && fitView(boundsOf(layout.tables, layout.links)), [layout, fitView]);
  // Fitted when a diagram is loaded and shown (a hidden tab has no size yet: once it has one)
  const fitted = useRef<number | null>(null);
  const loadId = diagram.data?.loadId ?? null;
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !layout || loadId === null) return;
    const observer = new ResizeObserver(() => {
      if (fitted.current !== loadId && fitView(boundsOf(layout.tables, layout.links))) fitted.current = loadId;
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [layout, loadId, fitView, canvasRef]);

  // ⌘Z / ⌘⇧Z (Ctrl+Z / Ctrl+Y on Windows), and Escape to clear the highlight
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      // Not while typing, nor behind a confirmation
      const typing = "input:not([type=color]), textarea, [contenteditable='true'], .cm-editor";
      if ((event.target as Element | null)?.closest?.(typing) || useConfirm.getState().request) return;
      const key = event.key.toLowerCase();
      const redoKey = (key === "z" && event.shiftKey) || (isWindows && key === "y");
      if (isOnlyModKey(event) && (key === "z" || redoKey)) {
        event.preventDefault();
        if (redoKey) redo();
        else undo();
      } else if (event.key === "Escape") setSelected(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, undo, redo]);

  const openTableQuery = useCallback(
    (name: string) => {
      const { connections, openQuery } = useWorkspace.getState();
      const engine = connections.find((c) => c.id === connectionId)?.engine ?? "postgres";
      openQuery(connectionId, database, defaultTableQuery(engine, schema, name), { run: true });
    },
    [connectionId, database, schema],
  );
  const onMenu = useCallback(
    (name: string, anchor: DOMRect) => {
      const colored = layoutRef.current?.tables.find((table) => table.name === name)?.color;
      openContextMenu({ clientX: anchor.left, clientY: anchor.bottom }, [
        { label: t("diagram.headerColor"), icon: <Palette size={14} />, onSelect: () => setColorFor({ name, anchor }) },
        ...(colored
          ? [
              {
                label: t("diagram.defaultColor"),
                icon: <RotateCcw size={14} />,
                onSelect: () => apply((current) => colorTable(current, name, undefined)),
              },
            ]
          : []),
        "separator",
        { label: t("diagram.newQuery"), icon: <SquareTerminal size={14} />, onSelect: () => openTableQuery(name) },
      ]);
    },
    [apply, openTableQuery, t],
  );

  const exportSvg = async () => {
    if (!layout) return;
    try {
      const path = await api.exportSvg(
        safeFileName(`${database} ${schema}`, "diagram"),
        diagramSvg(layout, readTheme()),
      );
      if (path) toast(t("lib.savedTo", { path }), "success");
    } catch (error) {
      toast(errorMessage(error), "error");
    }
  };

  const reset = async () => {
    const ok = await confirmDialog({
      title: t("diagram.resetTitle"),
      message: t("diagram.resetMessage"),
      confirmLabel: t("diagram.reset"),
      danger: true,
    });
    if (!ok) return;
    // Frozen meanwhile: an edit now would save the old diagram back
    setResetting(true);
    try {
      history.discard();
      await api.deleteDiagram(connectionId, database, schema);
      setSelected(null);
      // Forgotten, not just reloaded (that would keep the open one): laid out from scratch
      await queryClient.resetQueries({ queryKey });
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      history.discard();
      setResetting(false);
    }
  };

  const colorTarget = colorFor && layout?.tables.find((table) => table.name === colorFor.name);
  const closeColor = useCallback(() => setColorFor(null), []);

  return (
    <div className="flex h-full flex-col bg-panel">
      <DiagramToolbar
        schema={schema}
        counts={layout ? { tables: layout.tables.length, links: layout.links.length } : null}
        history={history}
        view={{ zoomIn, zoomOut, fit }}
        onExport={exportSvg}
        onReset={reset}
        resetting={resetting}
      />

      <div className="relative min-h-0 flex-1">
        <DiagramCanvas
          view={view}
          layout={layout}
          theme={theme}
          selected={selected}
          onSelect={setSelected}
          onMenu={onMenu}
          preview={preview}
          onDrop={onDrop}
        />

        {diagram.isLoading && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 text-muted">
            <Spinner /> {t("diagram.loading")}
          </div>
        )}
        {diagram.error && !layout && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center">
            <p className="max-w-lg whitespace-pre-wrap text-[13px] text-danger-fg select-text">
              {diagram.error instanceof EngineError ? t("diagram.engineFailed") : errorMessage(diagram.error)}
            </p>
            <Button onClick={() => diagram.refetch()}>
              <RefreshCw size={14} /> {t("query.retry")}
            </Button>
          </div>
        )}
        {layout?.tables.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center text-[13px] text-faint">
            {t("diagram.empty")}
          </div>
        )}
      </div>

      {colorFor && colorTarget && (
        <ColorPopover
          anchor={colorFor.anchor}
          color={colorTarget.color ?? theme.accent}
          onChange={(color) => apply((current) => colorTable(current, colorFor.name, color), `color:${colorFor.name}`)}
          onClose={closeColor}
        />
      )}
    </div>
  );
}
