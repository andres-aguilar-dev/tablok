import type { ReactNode } from "react";

/** Small colored label (true/false, PK, object type...) */
export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "ok" | "accent" | "warn" | "danger";
}) {
  const tones = {
    neutral: "bg-fg/6 text-muted",
    ok: "bg-ok/15 text-ok-fg",
    accent: "bg-accent/15 text-accent-text",
    warn: "bg-warn/15 text-warn-fg",
    danger: "bg-danger/15 text-danger-fg",
  };
  return (
    <span className={`inline-flex h-5 items-center rounded px-1.5 text-[11px] font-medium ${tones[tone]}`}>
      {children}
    </span>
  );
}
