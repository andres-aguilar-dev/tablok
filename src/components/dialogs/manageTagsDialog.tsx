import { Lock, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { errorMessage, type Tag } from "../../api/api";
import { useT } from "../../i18n";
import { TAG_PRESETS, tagName, uniqueName } from "../../lib/library";
import { toast } from "../../stores/feedback";
import { useLibrary } from "../../stores/library";
import { useWorkspace } from "../../stores/workspace";
import { Button } from "../ui/button";
import { ColorPalette, swatch } from "../ui/colorPalette";
import { IconButton } from "../ui/iconButton";
import { Input } from "../ui/input";
import { Modal } from "../ui/modal";
import { Spinner } from "../ui/spinner";

/**
 * Add, rename, recolor and delete the user's tags (the built-in ones are fixed). Changes are a
 * draft until Save; deleted tags are then cleared from the connections that used them.
 */
export function ManageTagsDialog({ onClose }: { onClose: () => void }) {
  const [draft, setDraft] = useState<Tag[]>(() => useLibrary.getState().tags);
  // Row whose color palette is open
  const [editingColor, setEditingColor] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const t = useT();
  const connections = useWorkspace((s) => s.connections);
  const valid = draft.every((tag) => tag.name.trim());
  const kept = new Set(draft.map((tag) => tag.id));
  const orphaned = connections.filter((c) => c.tagId && !kept.has(c.tagId)).length;

  const update = (index: number, patch: Partial<Tag>) =>
    setDraft((tags) => tags.map((tag, i) => (i === index ? { ...tag, ...patch } : tag)));

  const add = () => {
    const used = new Set(draft.map((tag) => tag.color));
    const color = TAG_PRESETS.find((preset) => !used.has(preset)) ?? TAG_PRESETS[0];
    const name = uniqueName(
      t("dialogs.newTag"),
      draft.map((tag) => tag.name),
    );
    setDraft((tags) => [...tags, { id: "", name, color, builtin: false }]);
    setEditingColor(draft.length);
  };

  const save = async () => {
    setSaving(true);
    try {
      await useLibrary.getState().saveTags(draft.map((tag) => ({ ...tag, name: tag.name.trim() })));
      onClose();
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={t("dialogs.manageTags")}
      onClose={onClose}
      width={480}
      footer={
        <>
          <Button variant="ghost" className="mr-auto" onClick={add}>
            <Plus size={14} /> {t("dialogs.addTag")}
          </Button>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" onClick={save} disabled={!valid || saving}>
            {saving && <Spinner />} {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-xs text-muted">{t("dialogs.tagsIntro")}</p>
        {draft.length === 0 && <p className="py-4 text-center text-xs text-faint">{t("dialogs.noTags")}</p>}
        <ul className="flex flex-col gap-1.5">
          {draft.map((tag, index) => {
            const uses = tag.id ? connections.filter((c) => c.tagId === tag.id).length : 0;
            const paletteOpen = editingColor === index;
            return (
              <li key={tag.id || `new-${index}`} className="rounded-lg border border-line-strong">
                <div className="flex items-center gap-2 p-1.5 pl-2">
                  {tag.builtin ? (
                    // Built-in tags are fixed: no color, name or delete controls
                    <>
                      <span className="size-[18px] shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />
                      <span className="flex h-7 flex-1 items-center px-2.5 text-[13px]">{tagName(tag, t)}</span>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        title={t("dialogs.changeColor")}
                        aria-label={t("dialogs.colorOf", { name: tag.name || t("dialogs.tag") })}
                        aria-expanded={paletteOpen}
                        onClick={() => setEditingColor(paletteOpen ? null : index)}
                        className={swatch(paletteOpen)}
                        style={{ backgroundColor: tag.color }}
                      />
                      <Input
                        value={tag.name}
                        aria-label={t("dialogs.tagName")}
                        placeholder={t("common.name")}
                        maxLength={40}
                        onChange={(event) => update(index, { name: event.target.value })}
                        className={`h-7 flex-1 ${tag.name.trim() ? "" : "border-danger"}`}
                      />
                    </>
                  )}
                  <span className="w-24 shrink-0 text-right text-[11px] text-faint">
                    {uses > 0
                      ? uses === 1
                        ? t("dialogs.connectionsOne")
                        : t("dialogs.connectionsOther", { count: uses })
                      : tag.builtin
                        ? t("dialogs.builtin")
                        : ""}
                  </span>
                  {tag.builtin ? (
                    <span
                      title={t("dialogs.builtinLocked")}
                      className="flex size-7 shrink-0 items-center justify-center text-faint"
                    >
                      <Lock size={13} />
                    </span>
                  ) : (
                    <IconButton
                      label={t("dialogs.deleteTag", { name: tag.name || t("dialogs.tag") })}
                      className="size-7 hover:text-danger"
                      onClick={() => {
                        setDraft((tags) => tags.filter((_, i) => i !== index));
                        setEditingColor(null);
                      }}
                    >
                      <Trash2 size={14} />
                    </IconButton>
                  )}
                </div>
                {paletteOpen && !tag.builtin && (
                  <ColorPalette
                    className="border-t border-line px-2 py-2"
                    color={tag.color}
                    onChange={(color) => update(index, { color })}
                  />
                )}
              </li>
            );
          })}
        </ul>
        {orphaned > 0 && (
          <p className="text-xs text-warn-fg">
            {orphaned === 1 ? t("dialogs.orphanedOne") : t("dialogs.orphanedOther", { count: orphaned })}
          </p>
        )}
      </div>
    </Modal>
  );
}
