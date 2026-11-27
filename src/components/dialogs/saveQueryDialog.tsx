import { useState } from "react";

import { useSavedQueries } from "../../api/queries";
import { useT } from "../../i18n";
import { tagOf } from "../../lib/library";
import { suggestQueryName } from "../../lib/savedQueries";
import { closeSaveQueryDialog, type SaveQueryDialog as SaveQueryDialogState } from "../../stores/dialogs";
import { useLibrary } from "../../stores/library";
import { createFromTab, renameSaved } from "../../stores/savedQueries";
import { useWorkspace } from "../../stores/workspace";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { EngineIcon } from "../ui/engineIcon";
import { Field } from "../ui/field";
import { Input } from "../ui/input";
import { Modal } from "../ui/modal";
import { TagPill } from "../ui/tagBadge";

/** Saves a tab's SQL as a new saved query (name, optionally a .sql file too), or renames a saved query */
export function SaveQueryDialog({ state }: { state: SaveQueryDialogState }) {
  const tab = useWorkspace((s) =>
    state.mode === "save" ? s.tabs.find((candidate) => candidate.id === state.tabId) : undefined,
  );
  const saved = useSavedQueries().data?.find((q) => state.mode === "rename" && q.id === state.savedId);
  const connectionId = tab?.connectionId ?? saved?.connectionId;
  const database = tab?.database ?? saved?.database;
  const connection = useWorkspace((s) => s.connections.find((c) => c.id === connectionId));
  const tag = useLibrary((s) => tagOf(connection, s.tags));

  const [name, setName] = useState(() => (tab ? suggestQueryName(tab) : (saved?.name ?? "")));
  const [alsoFile, setAlsoFile] = useState(false);
  const [busy, setBusy] = useState(false);
  const t = useT();
  const valid = name.trim().length > 0 && (state.mode === "save" ? Boolean(tab) : Boolean(saved));

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    const ok =
      state.mode === "save" ? await createFromTab(state.tabId, name, alsoFile) : await renameSaved(state.savedId, name);
    setBusy(false);
    if (ok) closeSaveQueryDialog();
  };

  const title =
    state.mode === "rename"
      ? t("dialogs.renameSavedQuery")
      : tab?.savedQueryId
        ? t("dialogs.saveAsNewQuery")
        : t("dialogs.saveQuery");

  return (
    <Modal
      title={title}
      onClose={closeSaveQueryDialog}
      width={440}
      footer={
        <>
          <Button onClick={closeSaveQueryDialog}>{t("common.cancel")}</Button>
          <Button variant="primary" onClick={submit} disabled={!valid || busy}>
            {state.mode === "rename" ? t("common.rename") : t("common.save")}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Field label={t("common.name")}>
          <Input
            autoFocus
            value={name}
            placeholder={t("dialogs.queryName")}
            maxLength={200}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted">{t("dialogs.connection")}</span>
          <div className="flex h-8 min-w-0 items-center gap-2 rounded-md border border-line bg-raised/60 px-2.5 text-[13px]">
            {connection && <EngineIcon engine={connection.engine} size={14} />}
            <span className="min-w-0 truncate">
              {connection?.name ?? t("dialogs.deletedConnection")} <span className="text-muted">· {database}</span>
            </span>
            {tag && <TagPill tag={tag} className="ml-auto shrink-0" />}
          </div>
        </div>
        {state.mode === "save" && (
          <Checkbox checked={alsoFile} onChange={setAlsoFile} label={t("dialogs.alsoSaveFile")} />
        )}
        {/* Enter submits */}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
