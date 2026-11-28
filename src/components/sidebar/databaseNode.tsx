import { Database, Folder, FolderOpen, Network, RefreshCw, Shapes, SquareTerminal } from "lucide-react";
import { useMemo } from "react";

import type { ConnectionConfig } from "../../api/api";
import { queryClient, useObjects, useSchemas } from "../../api/queries";
import { useT } from "../../i18n";
import { ENGINES } from "../../lib/engines";
import { useWorkspace } from "../../stores/workspace";
import { openContextMenu } from "../shell/contextMenu";
import { IconButton } from "../ui/iconButton";
import { Spinner } from "../ui/spinner";
import { ObjectFolder } from "./objectFolder";
import { StatusRow, TreeRow } from "./treeRow";
import { useOpen } from "./treeState";

export function DatabaseNode({
  connection,
  database,
  defaultOpen,
}: {
  connection: ConnectionConfig;
  database: string;
  defaultOpen: boolean;
}) {
  const path = `${connection.id}/${database}`;
  const [open, toggle] = useOpen(path, defaultOpen);
  const [schemasOpen, toggleSchemas] = useOpen(`${path}/schemas`, true);
  // A SQLite file has no schemas: its tables and views hang directly from the database
  const flat = connection.engine === "sqlite";
  const schemas = useSchemas(connection.id, database, open && schemasOpen && !flat);
  const newQueryTab = useWorkspace((s) => s.newQueryTab);
  const openDiagram = useWorkspace((s) => s.openDiagram);
  const setFocus = useWorkspace((s) => s.setFocus);
  const t = useT();

  return (
    <>
      <TreeRow
        depth={1}
        open={open}
        onToggle={() => {
          toggle();
          setFocus(connection.id, database);
        }}
        onContextMenu={(event) =>
          openContextMenu(event, [
            {
              label: t("sidebar.newQuery"),
              icon: <SquareTerminal size={14} />,
              onSelect: () => newQueryTab(connection.id, database),
            },
            // Without schemas, the database's own tables
            ...(flat
              ? [
                  {
                    label: t("sidebar.viewDiagram"),
                    icon: <Network size={14} />,
                    onSelect: () => openDiagram(connection.id, database, ENGINES[connection.engine].defaultSchema),
                  },
                ]
              : []),
            {
              label: t("common.refresh"),
              icon: <RefreshCw size={14} />,
              onSelect: () =>
                queryClient.invalidateQueries({
                  predicate: (q) => q.queryKey[1] === connection.id && q.queryKey[2] === database,
                }),
            },
          ])
        }
        icon={<Database size={15} className="text-accent-text" />}
        label={<span className="font-medium">{database}</span>}
        extra={
          flat && (
            <DiagramButton
              onClick={() => openDiagram(connection.id, database, ENGINES[connection.engine].defaultSchema)}
            />
          )
        }
      />
      {open && flat && (
        <SchemaObjects
          connection={connection}
          database={database}
          schema={ENGINES[connection.engine].defaultSchema}
          depth={2}
          defaultOpen={defaultOpen}
        />
      )}
      {open && !flat && (
        <>
          <TreeRow
            depth={2}
            open={schemasOpen}
            onToggle={() => toggleSchemas()}
            icon={
              schemasOpen ? (
                <FolderOpen size={15} className="text-muted" />
              ) : (
                <Folder size={15} className="text-muted" />
              )
            }
            label={t("sidebar.schemas")}
            extra={schemas.data && <span className="text-xs text-faint">{schemas.data.length}</span>}
          />
          {schemasOpen && (
            <>
              <StatusRow
                depth={3}
                loading={schemas.isLoading}
                error={schemas.error}
                onRetry={() => schemas.refetch()}
              />
              {schemas.data?.map((schema, index) => (
                <SchemaNode
                  key={schema}
                  connection={connection}
                  database={database}
                  schema={schema}
                  defaultOpen={defaultOpen && index === 0}
                />
              ))}
            </>
          )}
        </>
      )}
    </>
  );
}

/** Opens the diagram, from the row of the schema (or SQLite database) it draws; shown on hover */
function DiagramButton({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <span className="hidden items-center group-hover:flex" onClick={(event) => event.stopPropagation()}>
      <IconButton label={t("sidebar.viewDiagram")} className="size-6" onClick={onClick}>
        <Network size={13} />
      </IconButton>
    </span>
  );
}

function SchemaNode({
  connection,
  database,
  schema,
  defaultOpen,
}: {
  connection: ConnectionConfig;
  database: string;
  schema: string;
  defaultOpen: boolean;
}) {
  const path = `${connection.id}/${database}/${schema}`;
  const [open, toggle] = useOpen(path, defaultOpen);
  // Same query as the folders below: only for the "refreshing" spinner
  const objects = useObjects(connection.id, database, schema, open);
  const openDiagram = useWorkspace((s) => s.openDiagram);
  const t = useT();

  return (
    <>
      <TreeRow
        depth={3}
        open={open}
        onToggle={() => toggle()}
        onContextMenu={(event) =>
          openContextMenu(event, [
            {
              label: t("sidebar.viewDiagram"),
              icon: <Network size={14} />,
              onSelect: () => openDiagram(connection.id, database, schema),
            },
          ])
        }
        icon={<Shapes size={15} className="text-icon-schema" />}
        label={schema}
        extra={
          <>
            {objects.isFetching && !objects.isLoading && <Spinner size={12} className="text-faint" />}
            <DiagramButton onClick={() => openDiagram(connection.id, database, schema)} />
          </>
        }
      />
      {open && (
        <SchemaObjects
          connection={connection}
          database={database}
          schema={schema}
          depth={4}
          defaultOpen={defaultOpen}
        />
      )}
    </>
  );
}

/** The Tables and Views folders of a schema (or of a SQLite database, which has no schemas), at `depth` */
function SchemaObjects({
  connection,
  database,
  schema,
  depth,
  defaultOpen,
}: {
  connection: ConnectionConfig;
  database: string;
  schema: string;
  depth: number;
  defaultOpen: boolean;
}) {
  const objects = useObjects(connection.id, database, schema, true);
  const tables = useMemo(
    () => objects.data?.filter((o) => o.kind === "table" || o.kind === "foreign_table") ?? [],
    [objects.data],
  );
  const views = useMemo(
    () => objects.data?.filter((o) => o.kind === "view" || o.kind === "materialized_view") ?? [],
    [objects.data],
  );

  return (
    <>
      <StatusRow depth={depth} loading={objects.isLoading} error={objects.error} onRetry={() => objects.refetch()} />
      {objects.data && (
        <>
          <ObjectFolder
            connection={connection}
            database={database}
            schema={schema}
            kind="tables"
            objects={tables}
            defaultOpen={defaultOpen}
            depth={depth}
          />
          <ObjectFolder
            connection={connection}
            database={database}
            schema={schema}
            kind="views"
            objects={views}
            defaultOpen={false}
            depth={depth}
          />
        </>
      )}
    </>
  );
}
