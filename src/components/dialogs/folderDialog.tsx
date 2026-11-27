import { Folder as FolderIcon } from "lucide-react";
import { useState } from "react";

import { useT } from "../../i18n";
import { withAlpha } from "../../lib/color";
import { DEFAULT_FOLDER_COLOR } from "../../lib/library";
import { closeFolderDialog, type FolderDialog as FolderDialogState } from "../../stores/dialogs";
import { useLibrary } from "../../stores/library";
import { Button } from "../ui/button";
import { ColorPalette } from "../ui/colorPalette";
import { Field } from "../ui/field";
import { Input } from "../ui/input";
import { Modal } from "../ui/modal";

/** Creates a folder or edits its name and color (gray by default) */
export function FolderDialog({ state }: { state: FolderDialogState }) {
  const folder = useLibrary((s) =>
    state.mode === "edit" ? s.folders.find((f) => f.id === state.folderId) : undefined,
  );
  const [name, setName] = useState(folder?.name ?? "");
  const [color, setColor] = useState(folder?.color ?? DEFAULT_FOLDER_COLOR);
  const valid = name.trim().length > 0;
  const t = useT();

  const save = async () => {
    if (!valid) return;
    const library = useLibrary.getState();
    if (state.mode === "edit") await library.updateFolder(state.folderId, { name, color });
    else await library.createFolder(name, color);
    closeFolderDialog();
  };

  return (
    <Modal
      title={state.mode === "edit" ? t("dialogs.editFolder") : t("dialogs.newFolder")}
      onClose={closeFolderDialog}
      width={400}
      footer={
        <>
          <Button onClick={closeFolderDialog}>{t("common.cancel")}</Button>
          <Button variant="primary" onClick={save} disabled={!valid}>
            {state.mode === "edit" ? t("common.save") : t("dialogs.create")}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Field label={t("common.name")}>
          <div className="flex items-center gap-2">
            <FolderIcon size={20} className="shrink-0" style={{ color }} fill={withAlpha(color, 0.25)} />
            <Input
              autoFocus
              value={name}
              placeholder={t("dialogs.folderName")}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted">{t("dialogs.color")}</span>
          <ColorPalette color={color} onChange={setColor} />
        </div>
        {/* Enter submits */}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
