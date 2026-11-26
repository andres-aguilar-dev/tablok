import { MSSQL, PostgreSQL, sql } from "@codemirror/lang-sql";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import CodeMirror, { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { forwardRef, useImperativeHandle, useMemo, useRef } from "react";

import type { Engine } from "../../lib/api";

const theme = EditorView.theme(
  {
    "&": { height: "100%", backgroundColor: "var(--color-surface)", color: "#d7dce4", fontSize: "13.5px" },
    ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.65" },
    ".cm-content": { padding: "10px 0", caretColor: "#7fb0ff" },
    ".cm-gutters": { backgroundColor: "var(--color-surface)", color: "#4b5361", border: "none", paddingLeft: "6px" },
    ".cm-lineNumbers .cm-gutterElement": { padding: "0 14px 0 8px", minWidth: "32px" },
    ".cm-activeLine": { backgroundColor: "rgb(255 255 255 / 0.025)" },
    ".cm-activeLineGutter": { backgroundColor: "transparent", color: "#9aa3b1" },
    "&.cm-focused .cm-cursor": { borderLeftColor: "#7fb0ff", borderLeftWidth: "2px" },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
      backgroundColor: "#24406b !important",
    },
    ".cm-matchingBracket": { backgroundColor: "rgb(127 176 255 / 0.18)", outline: "none" },
    ".cm-tooltip": {
      backgroundColor: "var(--color-raised)",
      border: "1px solid var(--color-line-strong)",
      borderRadius: "8px",
      overflow: "hidden",
    },
    ".cm-tooltip-autocomplete > ul": { fontFamily: "var(--font-mono)", fontSize: "12.5px", maxHeight: "18em" },
    ".cm-tooltip-autocomplete > ul > li": { padding: "3px 10px !important" },
    ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "var(--color-accent)", color: "white" },
    ".cm-completionDetail": { color: "#8d95a3", fontStyle: "normal", marginLeft: "8px" },
    ".cm-placeholder": { color: "#4b5361" },
  },
  { dark: true },
);

// Colors match the mockups: blue keywords, orange numbers
const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier], color: "#4f9cff", fontWeight: "500" },
  { tag: [t.number, t.bool, t.null], color: "#f5a35c" },
  { tag: [t.string, t.special(t.string)], color: "#7ee0a1" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "#5d6574", fontStyle: "italic" },
  { tag: [t.typeName, t.standard(t.name)], color: "#c792ea" },
  { tag: [t.function(t.variableName), t.function(t.name)], color: "#82aaff" },
  { tag: [t.operator, t.punctuation, t.separator], color: "#9aa3b1" },
  { tag: [t.special(t.name)], color: "#ffcb6b" },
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
  const editor = useRef<ReactCodeMirrorRef>(null);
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
      sql({ dialect: engine === "postgres" ? PostgreSQL : MSSQL, schema, defaultSchema, upperCaseKeywords: true }),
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
      theme={theme}
      extensions={extensions}
      height="100%"
      className="h-full"
      placeholder="Write a query… (⌘↵ to run)"
      basicSetup={{ foldGutter: false, highlightActiveLine: true, autocompletion: true, searchKeymap: true }}
    />
  );
});
