import { Check, Globe, Settings } from "lucide-react";
import { useState } from "react";

import { DEFAULT_LANGUAGE, LANGUAGES, type Language, type MessageKey, translate } from "../../i18n";
import { useSettings } from "../../stores/settings";
import { Button } from "../ui/button";
import { Modal } from "../ui/modal";

/**
 * First launch: asks for the UI language. English is preselected and the dialog's own text follows
 * the language selected in it; Continue (or closing) keeps that one.
 */
export function LanguageDialog() {
  const [selected, setSelected] = useState<Language>(DEFAULT_LANGUAGE);
  const t = (key: MessageKey) => translate(selected, key);
  const confirm = () => useSettings.getState().set({ language: selected });
  // "You can change it later in {settings}": the placeholder becomes the gear icon and the word
  const [before, after = ""] = t("settings.changeLater").split("{settings}");

  return (
    <Modal
      title={
        <span className="flex items-center gap-2">
          <Globe size={16} className="text-accent" /> {t("settings.selectLanguage")}
        </span>
      }
      onClose={confirm}
      width={380}
      footer={
        <Button variant="primary" onClick={confirm}>
          {t("settings.continue")}
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-2">
          {LANGUAGES.map(({ value, label }) => {
            const active = selected === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={active}
                onClick={() => setSelected(value)}
                className={`relative flex aspect-[4/3] items-center justify-center rounded-lg border text-sm font-medium transition-colors ${
                  active ? "border-accent bg-accent/10 text-fg" : "border-line-strong text-muted hover:bg-hover"
                }`}
              >
                {label}
                {active && (
                  <span className="absolute top-2 right-2 flex size-4 items-center justify-center rounded-full bg-accent text-accent-fg">
                    <Check size={10} strokeWidth={3.5} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <p className="flex items-center gap-1 text-[11px] text-faint">
          {before}
          <span className="inline-flex items-center gap-1 text-muted">
            <Settings size={12} /> {t("settings.settingsName")}
          </span>
          {after}
        </p>
      </div>
    </Modal>
  );
}
