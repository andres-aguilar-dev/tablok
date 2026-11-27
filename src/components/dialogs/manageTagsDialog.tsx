import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { errorMessage, type Tag } from "../../api/api";
import { normalizeHex } from "../../lib/color";
import { TAG_PRESETS, uniqueName } from "../../lib/library";
import { toast } from "../../stores/feedback";
import { useLibrary } from "../../stores/library";
import { useWorkspace } from "../../stores/workspace";
import { Button } from "../ui/button";
import { IconButton } from "../ui/iconButton";
import { Input } from "../ui/input";
import { Modal } from "../ui/modal";
import { Spinner } from "../ui/spinner";

// Custom color button: a color wheel (same as the accent picker in Settings)
const COLOR_WHEEL =
  "conic-gradient(hsl(0 85% 60%), hsl(60 85% 55%), hsl(120 65% 45%), hsl(180 75% 45%), hsl(240 80% 62%), hsl(300 75% 58%), hsl(360 85% 60%))";

const swatch = (selected: boolean) =>
  `relative size-[18px] shrink-0 rounded-full ring-offset-2 ring-offset-panel transition-shadow ${
    selected ? "ring-2 ring-accent" : "hover:ring-2 hover:ring-line-strong"
  }`;

/**
 * Add, rename, recolor and delete tags. Changes are a draft until Save; deleted tags are then
 * cleared from the connections that used them.
 */
export function ManageTagsDialog({ onClose }: { onClose: () => void }) {
  const [draft, setDraft] = useState<Tag[]>(() => useLibrary.getState().tags);
  // Row whose color palette is open
  const [editingColor, setEditingColor] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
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
      "New tag",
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
      title="Manage tags"
      onClose={onClose}
      width={480}
      footer={
        <>
          <Button variant="ghost" className="mr-auto" onClick={add}>
            <Plus size={14} /> Add tag
          </Button>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={!valid || saving}>
            {saving && <Spinner />} Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-xs text-muted">
          A tag marks a connection in the sidebar, its tabs and the query toolbar, so production stands out.
        </p>
        {draft.length === 0 && <p className="py-4 text-center text-xs text-faint">No tags</p>}
        <ul className="flex flex-col gap-1.5">
          {draft.map((tag, index) => {
            const uses = tag.id ? connections.filter((c) => c.tagId === tag.id).length : 0;
            const paletteOpen = editingColor === index;
            return (
              <li key={tag.id || `new-${index}`} className="rounded-lg border border-line-strong">
                <div className="flex items-center gap-2 p-1.5 pl-2">
                  <button
                    type="button"
                    title="Change color"
                    aria-label={`Color of ${tag.name || "tag"}`}
                    aria-expanded={paletteOpen}
                    onClick={() => setEditingColor(paletteOpen ? null : index)}
                    className={swatch(paletteOpen)}
                    style={{ backgroundColor: tag.color }}
                  />
                  <Input
                    value={tag.name}
                    aria-label="Tag name"
                    placeholder="Name"
                    maxLength={40}
                    onChange={(event) => update(index, { name: event.target.value })}
                    className={`h-7 flex-1 ${tag.name.trim() ? "" : "border-danger"}`}
                  />
                  <span className="w-24 shrink-0 text-right text-[11px] text-faint">
                    {uses > 0 ? `${uses} connection${uses === 1 ? "" : "s"}` : tag.builtin ? "Built-in" : ""}
                  </span>
                  <IconButton
                    label={`Delete ${tag.name || "tag"}`}
                    className="size-7 hover:text-danger"
                    onClick={() => {
                      setDraft((tags) => tags.filter((_, i) => i !== index));
                      setEditingColor(null);
                    }}
                  >
                    <Trash2 size={14} />
                  </IconButton>
                </div>
                {paletteOpen && <ColorPalette color={tag.color} onChange={(color) => update(index, { color })} />}
              </li>
            );
          })}
        </ul>
        {orphaned > 0 && (
          <p className="text-xs text-warn-fg">
            {orphaned === 1 ? "1 connection uses" : `${orphaned} connections use`} a deleted tag and will be left
            without one.
          </p>
        )}
      </div>
    </Modal>
  );
}

function ColorPalette({ color, onChange }: { color: string; onChange: (color: string) => void }) {
  const isCustom = !TAG_PRESETS.some((preset) => preset === color);
  return (
    <div className="flex items-center gap-2 border-t border-line px-2 py-2">
      {TAG_PRESETS.map((preset) => (
        <button
          key={preset}
          type="button"
          title={preset}
          aria-label={preset}
          aria-pressed={color === preset}
          onClick={() => onChange(preset)}
          className={swatch(color === preset)}
          style={{ backgroundColor: preset }}
        />
      ))}
      <label
        title="Custom color"
        className={`${swatch(isCustom)} flex items-center justify-center`}
        style={{ background: COLOR_WHEEL }}
      >
        {isCustom && <span className="size-2.5 rounded-full" style={{ backgroundColor: color }} />}
        <input
          type="color"
          aria-label="Custom color"
          value={color}
          onChange={(event) => {
            const value = normalizeHex(event.target.value);
            if (value) onChange(value);
          }}
          className="absolute inset-0 size-full cursor-pointer opacity-0"
        />
      </label>
    </div>
  );
}
