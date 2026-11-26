import type { InputHTMLAttributes } from "react";

export function Input({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      spellCheck={false}
      autoCorrect="off"
      autoCapitalize="off"
      className={`h-8 w-full rounded-md border border-line-strong bg-surface px-2.5 text-[13px] text-fg outline-none placeholder:text-faint focus:border-accent ${className}`}
      {...props}
    />
  );
}
