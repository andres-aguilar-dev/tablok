import { MSSQL, PostgreSQL, type SQLDialect, SQLite, sql } from "@codemirror/lang-sql";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import CodeMirror, { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { forwardRef, useImperativeHandle, useMemo, useRef } from "react";

import type { Engine } from "../../api/api";
import { useT } from "../../i18n";
import { useResolvedTheme } from "../../lib/appearance";
import { shortcutLabel } from "../../lib/platform";

const DIALECTS: Record<Engine, SQLDialect> = { postgres: PostgreSQL, sqlserver: MSSQL, sqlite: SQLite };

// Colors come from the theme's CSS variables (styles.css), so the same styles work in both themes;
// the `dark` flag only adjusts CodeMirror's own base styles.
const themeSpec = {
  "&": { height: "100%", backgroundColor: "var(--surface)", color: "var(--syntax-text)", fontSize: "13.5px" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.65" },
  ".cm-content": { padding: "10px 0", caretColor: "var(--accent-text)" },
  ".cm-gutters": { backgroundColor: "var(--surface)", color: "var(--gutter)", border: "none", paddingLeft: "6px" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 14px 0 8px", minWidth: "32px" },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--fg) 3%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--gutter-active)" },
  "&.cm-focused .cm-cursor": { borderLeftColor: "var(--accent-text)", borderLeftWidth: "2px" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: "var(--selection) !important",
  },
  ".cm-matchingBracket": {
    backgroundColor: "color-mix(in srgb, var(--accent-text) 18%, transparent)",
    outline: "none",
  },
  ".cm-tooltip": {
    backgroundColor: "var(--raised)",
    border: "1px solid var(--line-strong)",
    borderRadius: "8px",
    overflow: "hidden",
  },
  ".cm-tooltip-autocomplete > ul": { fontFamily: "var(--font-mono)", fontSize: "12.5px", maxHeight: "18em" },
  ".cm-tooltip-autocomplete > ul > li": { padding: "3px 10px !important" },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "var(--accent)",
    color: "var(--accent-fg)",
  },
  ".cm-completionDetail": { color: "var(--muted)", fontStyle: "normal", marginLeft: "8px" },
  ".cm-placeholder": { color: "var(--gutter)" },
};

const themes = {
  dark: EditorView.theme(themeSpec, { dark: true }),
  light: EditorView.theme(themeSpec, { dark: false }),
};

// Colors match the mockups: blue keywords, orange numbers
const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier], color: "var(--syntax-keyword)", fontWeight: "500" },
  { tag: [t.number, t.bool, t.null], color: "var(--syntax-number)" },
  { tag: [t.string, t.special(t.string)], color: "var(--syntax-string)" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "var(--syntax-comment)", fontStyle: "italic" },
  { tag: [t.typeName, t.standard(t.name)], color: "var(--syntax-type)" },
  { tag: [t.function(t.variableName), t.function(t.name)], color: "var(--syntax-function)" },
  { tag: [t.operator, t.punctuation, t.separator], color: "var(--syntax-operator)" },
  { tag: [t.special(t.name)], color: "var(--syntax-special)" },
]);

export type SqlEditorHandle = {
  /** Selected text, or the whole document if nothing is selected */
  runnableText: () => string;
  focus: () => void;
};

export const SqlEditor = forwardRef<
  SqlEditorHandle,
  {
    value: string;
    onChange: (value: string) => void;
    onRun: () => void;
    engine: Engine;
    /** Tables (and known columns) for autocompletion */
    schema: Record<string, string[]>;
    defaultSchema?: string;
  }
>(function SqlEditor({ value, onChange, onRun, engine, schema, defaultSchema }, ref) {
  const translate = useT();
  const editor = useRef<ReactCodeMirrorRef>(null);
  const themeName = useResolvedTheme((s) => s.theme);
  const runRef = useRef(onRun);
  runRef.current = onRun;

  useImperativeHandle(ref, () => ({
    runnableText: () => {
      const view = editor.current?.view;
      if (!view) return value;
      const selection = view.state.selection.main;
      return selection.empty ? view.state.doc.toString() : view.state.sliceDoc(selection.from, selection.to);
    },
    focus: () => editor.current?.view?.focus(),
  }));

  const extensions = useMemo(
    () => [
      sql({ dialect: DIALECTS[engine], schema, defaultSchema, upperCaseKeywords: true }),
      syntaxHighlighting(highlight),
      Prec.highest(
        keymap.of([
          {
            key: "Mod-Enter",
            run: () => {
              runRef.current();
              return true;
            },
          },
        ]),
      ),
      EditorView.lineWrapping,
    ],
    [engine, schema, defaultSchema],
  );

  return (
    <CodeMirror
      ref={editor}
      value={value}
      onChange={onChange}
      theme={themes[themeName]}
      extensions={extensions}
      height="100%"
      className="h-full"
      placeholder={translate("query.editorPlaceholder", { shortcut: shortcutLabel("Enter") })}
      basicSetup={{ foldGutter: false, highlightActiveLine: true, autocompletion: true, searchKeymap: true }}
    />
  );
});
