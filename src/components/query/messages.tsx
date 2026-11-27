import { CircleAlert, Info } from "lucide-react";
import { useEffect, useRef } from "react";

import { currentLocale, useT } from "../../i18n";
import type { Tab } from "../../stores/workspace";
import { Empty } from "./empty";

export function Messages({ tab }: { tab: Tab }) {
  const t = useT();
  const end = useRef<HTMLDivElement>(null);
  // Braces on purpose: in newer browsers scrollIntoView returns a Promise, which useEffect doesn't accept
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll to the bottom whenever a log entry is added
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [tab.log.length]);

  if (!tab.log.length) return <Empty text={t("query.noMessages")} />;
  return (
    <div className="scroll-thin min-h-0 flex-1 overflow-y-auto bg-surface px-3 py-2 font-mono text-[12.5px] select-text">
      {tab.log.map((entry, index) => (
        <div
          key={index}
          className={`flex gap-3 border-b border-line/50 py-1.5 last:border-0 ${entry.kind === "error" ? "text-danger-fg" : "text-fg/85"}`}
        >
          <span className="shrink-0 text-faint">{new Date(entry.at).toLocaleTimeString(currentLocale())}</span>
          {entry.kind === "error" ? (
            <CircleAlert size={14} className="mt-0.5 shrink-0" />
          ) : (
            <Info size={14} className="mt-0.5 shrink-0 text-faint" />
          )}
          <span className="whitespace-pre-wrap break-words">{entry.text}</span>
        </div>
      ))}
      <div ref={end} />
    </div>
  );
}
