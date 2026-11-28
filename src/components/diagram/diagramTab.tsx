import { useQuery } from "@tanstack/react-query";
import { Palette, RefreshCw, RotateCcw, SquareTerminal } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api, errorMessage, type SchemaGraph } from "../../api/api";
import { keys, queryClient, withPassword } from "../../api/queries";
import { useT } from "../../i18n";
import { withAlpha } from "../../lib/color";
import {
  BOX,
  boundsOf,
  type DiagramLayout,
  layoutDiagram,
  type Measure,
  type Point,
  ZONE_OPACITY,
  zoneAreas,
} from "../../lib/diagram";
import { colorTable, docOf, isDoc, moveTable, previewLinks, restoreLayout } from "../../lib/diagramEdit";
import { diagramSvg, type SvgTheme } from "../../lib/diagramSvg";
import { isOnlyModKey, isWindows, safeFileName } from "../../lib/platform";
import { confirmDialog, toast, useConfirm } from "../../stores/feedback";
import { defaultTableQuery } from "../../stores/settings";
import { useWorkspace } from "../../stores/workspace";
import { openContextMenu } from "../shell/contextMenu";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { ColorPopover } from "./colorPopover";
import { DiagramToolbar } from "./diagramToolbar";
import { LinkLines } from "./linkLines";
import { TableBox } from "./tableBox";
import { useDiagramHistory } from "./useDiagramHistory";
import { GRID_OVERFLOW, usePanZoom } from "./usePanZoom";
import { DRAG_THRESHOLD, useTableDrag } from "./useTableDrag";

/** Font weights the boxes use: names in regular, the header and key columns in semibold */
const FONT_WEIGHT = { regular: 400, bold: 600 };
/** Average width of a character, in ems, if the text can't be measured */
const FALLBACK_CHAR_WIDTH = 0.6;

/** Text widths in the UI font, so the boxes are sized as they render */
function createMeasure(): Measure {
  const context = document.createElement("canvas").getContext("2d");
  const family = getComputedStyle(document.body).fontFamily;
  return (text, bold) => {
    if (!context) return text.length * BOX.fontSize * FALLBACK_CHAR_WIDTH;
    context.font = `${bold ? FONT_WEIGHT.bold : FONT_WEIGHT.regular} ${BOX.fontSize}px ${family}`;
    return context.measureText(text).width;
  };
}

/** A CSS variable of the current theme */
const themeColor = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();

/** The theme's colors, for the SVG export */
function svgTheme(): SvgTheme {
  const fg = themeColor("fg");
  return {
    background: themeColor("surface"),
    // As rgba(): SVG viewers don't all read color-mix()
    zone: withAlpha(fg, ZONE_OPACITY),
    box: themeColor("raised"),
    border: themeColor("line-strong"),
    separator: themeColor("line"),
    text: fg,
    faint: themeColor("faint"),
    key: themeColor("key"),
    line: themeColor("muted"),
    accent: themeColor("accent"),
    accentText: themeColor("accent-fg"),
    font: getComputedStyle(document.body).fontFamily,
  };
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

  const { viewportRef, gridRef, layerRef, fitView, scale, zoomIn, zoomOut } = usePanZoom();
  const [selected, setSelected] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ name: string; at: Point } | null>(null);
  const [colorFor, setColorFor] = useState<{ name: string; anchor: DOMRect } | null>(null);

  useTableDrag(layerRef, {
    position: (name) => layout?.tables.find((table) => table.name === name),
    scale,
    onMove: (name, at) => setDrag({ name, at }),
    onDrop: (name, at) => {
      // It stays where it was dropped, its lines as elbows, until they're routed (a frame later,
      // so a table with many lines doesn't freeze the drop)
      setDrag({ name, at });
      requestAnimationFrame(() =>
        setTimeout(() => {
          const current = layoutRef.current;
          if (graph && current) {
            const moved = moveTable(graph, current, name, at);
            apply(() => moved);
          }
          setDrag(null);
        }),
      );
    },
    onCancel: () => setDrag(null),
    onHeaderClick: (name) => setSelected((current) => (current === name ? null : name)),
  });

  const fit = useCallback(() => layout && fitView(boundsOf(layout.tables, layout.links)), [layout, fitView]);
  // Fitted when a diagram is loaded and shown (a hidden tab has no size yet: once it has one)
  const fitted = useRef<number | null>(null);
  const loadId = diagram.data?.loadId ?? null;
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !layout || loadId === null) return;
    const observer = new ResizeObserver(() => {
      if (fitted.current !== loadId && fitView(boundsOf(layout.tables, layout.links))) fitted.current = loadId;
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [layout, loadId, fitView, viewportRef]);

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

  // A click (not a pan) on the empty canvas clears the highlight
  const pressed = useRef<Point | null>(null);
  const canvasEvents = {
    onPointerDown: (event: React.PointerEvent) => {
      pressed.current = (event.target as Element).closest("[data-table]")
        ? null
        : { x: event.clientX, y: event.clientY };
    },
    onPointerUp: (event: React.PointerEvent) => {
      const from = pressed.current;
      if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) < DRAG_THRESHOLD) setSelected(null);
      pressed.current = null;
    },
  };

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
        diagramSvg(layout, svgTheme()),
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

  // The lines in three sets, so dragging a table or selecting another only redraws what changes
  const draggedName = drag?.name ?? null;
  const lines = useMemo(() => {
    const touches = (name: string | null) => (link: { key: { table: string; refTable: string } }) =>
      name !== null && (link.key.table === name || link.key.refTable === name);
    const shown = layout?.links.filter((link) => !touches(draggedName)(link)) ?? [];
    return { normal: shown.filter((link) => !touches(selected)(link)), accent: shown.filter(touches(selected)) };
  }, [layout, selected, draggedName]);
  const preview = useMemo(
    () => (drag && graph && layout ? previewLinks(graph, layout, drag.name, drag.at) : []),
    [drag, graph, layout],
  );
  const zones = useMemo(() => (layout ? zoneAreas(layout.tables) : []), [layout]);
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
        <div
          ref={viewportRef}
          {...canvasEvents}
          className="absolute inset-0 cursor-grab touch-none overflow-hidden bg-surface"
        >
          <div
            ref={gridRef}
            className="pointer-events-none absolute will-change-transform"
            style={{
              inset: -GRID_OVERFLOW,
              backgroundImage: "radial-gradient(circle, var(--line-strong) 1px, transparent 1px)",
            }}
          />
          {/* `group`: the boxes hide their columns when the layer says `data-detail="low"` */}
          <div ref={layerRef} className="group absolute top-0 left-0 origin-top-left will-change-transform">
            {zones.map((zone) => (
              <div
                key={`${zone.x},${zone.y}`}
                className="absolute rounded-2xl"
                style={{
                  left: zone.x,
                  top: zone.y,
                  width: zone.width,
                  height: zone.height,
                  backgroundColor: `color-mix(in srgb, var(--fg) ${ZONE_OPACITY * 100}%, transparent)`,
                }}
              />
            ))}
            <LinkLines links={lines.normal} tone="normal" />
            <LinkLines links={preview} tone="preview" />
            {layout?.tables.map((table) => (
              <TableBox
                key={table.name}
                table={table.name === drag?.name ? { ...table, ...drag.at } : table}
                selected={table.name === selected}
                onMenu={onMenu}
              />
            ))}
            {/* Over the tables: the selected one's relations stay visible where they meet other boxes */}
            <LinkLines links={lines.accent} tone="accent" />
          </div>
        </div>

        {diagram.isLoading && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 text-muted">
            <Spinner /> {t("diagram.loading")}
          </div>
        )}
        {diagram.error && !layout && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center">
            <p className="max-w-lg whitespace-pre-wrap text-[13px] text-danger-fg select-text">
              {errorMessage(diagram.error)}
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
          color={colorTarget.color ?? themeColor("accent")}
          onChange={(color) => apply((current) => colorTable(current, colorFor.name, color), `color:${colorFor.name}`)}
          onClose={closeColor}
        />
      )}
    </div>
  );
}
