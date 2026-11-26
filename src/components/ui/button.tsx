import type { ButtonHTMLAttributes } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger";

const variants: Record<Variant, string> = {
  primary: "bg-accent text-accent-fg hover:bg-accent-hover disabled:bg-accent/40 disabled:text-accent-fg/50",
  secondary: "bg-raised text-fg border border-line-strong hover:bg-hover disabled:opacity-50",
  ghost: "text-muted hover:text-fg hover:bg-hover disabled:opacity-40",
  danger: "bg-danger/90 text-white hover:bg-danger disabled:opacity-50",
};

export function Button({
  variant = "secondary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition-colors disabled:pointer-events-none ${variants[variant]} ${className}`}
      {...props}
    />
  );
}
