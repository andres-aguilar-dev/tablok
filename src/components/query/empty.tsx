/** Centered placeholder for an empty results or messages panel */
export function Empty({ text }: { text: string }) {
  return <div className="flex h-full items-center justify-center text-[13px] text-faint">{text}</div>;
}
