import { useQuery } from "@tanstack/react-query";
import { Maximize, Network, RefreshCw, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useRef } from "react";

import { api, errorMessage } from "../../api/api";
import { keys, withPassword } from "../../api/queries";
import { useT } from "../../i18n";
import { BOX, type DiagramLayout, layoutDiagram, type Measure } from "../../lib/diagram";
import { isMac } from "../../lib/platform";
import { Button } from "../ui/button";
import { IconButton } from "../ui/iconButton";
import { Spinner } from "../ui/spinner";
import { LinkLines } from "./linkLines";
import { TableBox } from "./tableBox";
import { GRID_OVERFLOW, usePanZoom } from "./usePanZoom";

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

/** The diagram of a schema: its tables and foreign keys on an endless canvas. Loads once shown. */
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
  // Laid out once and cached like the rest of the metadata (refreshed with the button or the tree)
  const diagram = useQuery({
    queryKey: keys.schemaGraph(connectionId, database, schema),
    queryFn: async () => {
      const graph = await withPassword(connectionId, () => api.schemaGraph(connectionId, database, schema));
      return layoutDiagram(graph, createMeasure());
    },
    enabled: active,
  });
  const { viewportRef, gridRef, layerRef, fitView, zoomIn, zoomOut } = usePanZoom();
  const layout = diagram.data;

  // Fitted when it's first shown: a hidden tab has no size yet, so wait until it has one
  const fitted = useRef<DiagramLayout | null>(null);
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !layout) return;
    const observer = new ResizeObserver(() => {
      if (fitted.current !== layout && fitView(layout.width, layout.height)) fitted.current = layout;
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [layout, fitView, viewportRef]);

  return (
    <div className="flex h-full flex-col bg-panel">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
        <Network size={15} className="text-accent-text" />
        <span className="font-medium">{schema}</span>
        {layout && (
          <span className="text-xs text-muted">
            {t("diagram.summary", { tables: layout.tables.length, links: layout.links.length })}
          </span>
        )}
        <div className="flex-1" />
        <span className="min-w-0 truncate text-xs text-faint">{t("diagram.hint", { mod: isMac ? "⌘" : "Ctrl" })}</span>
        <IconButton label={t("diagram.zoomOut")} onClick={zoomOut} disabled={!layout}>
          <ZoomOut size={15} />
        </IconButton>
        <IconButton label={t("diagram.zoomIn")} onClick={zoomIn} disabled={!layout}>
          <ZoomIn size={15} />
        </IconButton>
        <IconButton
          label={t("diagram.fit")}
          onClick={() => layout && fitView(layout.width, layout.height)}
          disabled={!layout}
        >
          <Maximize size={15} />
        </IconButton>
        <IconButton label={t("common.refresh")} onClick={() => diagram.refetch()} disabled={diagram.isFetching}>
          {diagram.isFetching ? <Spinner size={14} /> : <RefreshCw size={15} />}
        </IconButton>
      </div>

      <div className="relative min-h-0 flex-1">
        <div ref={viewportRef} className="absolute inset-0 cursor-grab touch-none overflow-hidden bg-surface">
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
            {layout && (
              <>
                {layout.zones.map((zone) => (
                  <div
                    key={`${zone.x},${zone.y}`}
                    className="absolute rounded-2xl bg-fg/[0.03]"
                    style={{ left: zone.x, top: zone.y, width: zone.width, height: zone.height }}
                  />
                ))}
                <LinkLines links={layout.links} width={layout.width} height={layout.height} />
                {layout.tables.map((table) => (
                  <TableBox key={table.name} table={table} />
                ))}
              </>
            )}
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
    </div>
  );
}
