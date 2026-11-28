// Routes a dropped table's lines off the main thread: a table with many keys takes a moment, and the
// canvas keeps moving meanwhile
import type { SchemaGraph } from "../../api/api";
import type { DiagramLayout, Point } from "../../lib/diagram";
import { moveTable } from "../../lib/diagramEdit";

export type MoveRequest = { id: number; graph: SchemaGraph; layout: DiagramLayout; name: string; at: Point };
/** The new layout, or null when the table didn't move (no room, or dropped where it was) */
export type MoveResult = { id: number; layout: DiagramLayout | null };

self.onmessage = ({ data }: MessageEvent<MoveRequest>) => {
  const moved = moveTable(data.graph, data.layout, data.name, data.at);
  const result: MoveResult = { id: data.id, layout: moved === data.layout ? null : moved };
  self.postMessage(result);
};
