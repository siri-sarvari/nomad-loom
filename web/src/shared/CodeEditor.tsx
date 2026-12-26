import { useEffect, useRef, useState } from "react";
import { Box } from "@mui/material";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { json } from "@codemirror/lang-json";
import {
  HighlightStyle,
  bracketMatching,
  syntaxHighlighting,
} from "@codemirror/language";
import { setDiagnostics } from "@codemirror/lint";
import { Compartment, EditorState } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { hcl } from "codemirror-lang-hcl";
import { borderVars } from "../theme/cssVariables";

export type EditorDiagnostic = {
  line: number;
  column?: number;
  message: string;
};

type Props = {
  label: string;
  value: string;
  onChange?: (value: string) => void;
  readOnly?: boolean;
  language?: "json" | "hcl";
  diagnostics?: readonly EditorDiagnostic[];
  invalid?: boolean;
  describedBy?: string;
  minHeight?: number;
  maxHeight?: number;
  height?: number;
};

function languageSupport(language: "json" | "hcl") {
  return language === "json" ? json() : hcl();
}

const highlight = HighlightStyle.define([
  {
    tag: [tags.keyword, tags.controlKeyword, tags.definitionKeyword],
    color: "var(--mui-palette-primary-main)",
  },
  {
    tag: [tags.typeName, tags.namespace, tags.labelName],
    color: "var(--mui-palette-primary-main)",
  },
  {
    tag: [tags.string, tags.special(tags.string)],
    color: "var(--mui-palette-success-main)",
  },
  {
    tag: [tags.number, tags.integer, tags.float],
    color: "var(--mui-palette-warning-main)",
  },
  { tag: tags.bool, color: "var(--mui-palette-info-main)" },
  { tag: tags.null, color: "var(--mui-palette-text-secondary)" },
  {
    tag: [
      tags.propertyName,
      tags.variableName,
      tags.function(tags.variableName),
    ],
    color: "var(--mui-palette-text-primary)",
  },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment],
    color: "var(--mui-palette-text-secondary)",
    fontStyle: "italic",
  },
  {
    tag: [
      tags.punctuation,
      tags.separator,
      tags.bracket,
      tags.brace,
      tags.paren,
      tags.squareBracket,
      tags.operator,
      tags.arithmeticOperator,
      tags.compareOperator,
      tags.logicOperator,
      tags.definitionOperator,
      tags.controlOperator,
      tags.derefOperator,
    ],
    color: "var(--mui-palette-text-secondary)",
  },
]);

const editorTheme = EditorView.theme({
  "&": {
    backgroundColor: "var(--mui-palette-background-paper)",
    color: "var(--mui-palette-text-primary)",
    fontFamily: "var(--loom-font-mono)",
    fontSize: "0.875rem",
  },
  ".cm-scroller": {
    overflow: "auto",
    fontFamily: "inherit",
    lineHeight: "1.5",
  },
  ".cm-content": {
    minHeight: "var(--loom-editor-min-height, 160px)",
    padding: "8px 0",
    caretColor: "var(--mui-palette-text-primary)",
  },
  ".cm-gutters": {
    backgroundColor: "var(--mui-palette-background-default)",
    color: "var(--mui-palette-text-secondary)",
    borderRight: "1px solid var(--mui-palette-divider)",
  },
  ".cm-lineNumbers .cm-gutterElement": {
    padding: "0 8px 0 10px",
  },
  ".cm-activeLine": {
    backgroundColor: "var(--mui-palette-action-hover)",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "var(--mui-palette-action-hover)",
  },
  "&.cm-focused": {
    outline: "none",
  },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
    backgroundColor: "var(--mui-palette-action-selected)",
  },
  ".cm-lintRange-error": {
    backgroundImage: "none",
    textDecoration: "underline wavy var(--mui-palette-error-main)",
    textUnderlineOffset: "3px",
  },
});

const graphemeSegmenter = new Intl.Segmenter(undefined, {
  granularity: "grapheme",
});

function clampedPosition(value: number | undefined) {
  if (value === undefined || !Number.isFinite(value)) return 1;
  return Math.max(1, Math.trunc(value));
}

export function diagnosticRange(
  state: EditorState,
  diagnostic: Pick<EditorDiagnostic, "line" | "column">,
) {
  const line = state.doc.line(
    Math.min(clampedPosition(diagnostic.line), state.doc.lines),
  );
  if (line.length === 0) return { from: line.from, to: line.from };

  let remaining = clampedPosition(diagnostic.column);
  let last = { from: line.from, to: line.from };
  for (const part of graphemeSegmenter.segment(line.text)) {
    const range = {
      from: line.from + part.index,
      to: line.from + part.index + part.segment.length,
    };
    if (remaining === 1) return range;
    remaining -= 1;
    last = range;
  }
  return last;
}

function diagnosticSpecs(
  state: EditorState,
  diagnostics: readonly EditorDiagnostic[],
) {
  return diagnostics.map((diagnostic) => ({
    ...diagnosticRange(state, diagnostic),
    severity: "error" as const,
    message: diagnostic.message,
  }));
}

function contentAttributes(
  label: string,
  invalid: boolean,
  describedBy?: string,
) {
  const attributes: Record<string, string> = {
    "aria-label": label,
    "aria-multiline": "true",
    spellcheck: "false",
    autocapitalize: "off",
    autocomplete: "off",
  };
  if (describedBy) attributes["aria-describedby"] = describedBy;
  if (invalid) attributes["aria-invalid"] = "true";
  return EditorView.contentAttributes.of(attributes);
}

export function CodeEditor({
  label,
  value,
  onChange,
  readOnly = false,
  language = "hcl",
  diagnostics = [],
  invalid = false,
  describedBy,
  minHeight = 160,
  maxHeight = 360,
  height,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const [attributes] = useState(() => new Compartment());
  const [languageConfig] = useState(() => new Compartment());
  const languageRef = useRef(language);
  const appliedLanguage = useRef(language);
  const onChangeRef = useRef(onChange);
  const appliedValue = useRef(value);
  const valueRef = useRef(value);
  const diagnosticsRef = useRef(diagnostics);
  const attributesRef = useRef({ label, invalid, describedBy });

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  useEffect(() => {
    diagnosticsRef.current = diagnostics;
  }, [diagnostics]);

  useEffect(() => {
    attributesRef.current = { label, invalid, describedBy };
  }, [label, invalid, describedBy]);

  useEffect(() => {
    valueRef.current = value;
    const instance = view.current;
    if (!instance || appliedValue.current === value) return;
    appliedValue.current = value;
    instance.dispatch({
      changes: { from: 0, to: instance.state.doc.length, insert: value },
      selection: { anchor: 0 },
    });
  }, [value]);

  useEffect(() => {
    if (!host.current) return;
    appliedLanguage.current = languageRef.current;
    const state = EditorState.create({
      doc: valueRef.current,
      extensions: [
        lineNumbers(),
        history(),
        drawSelection(),
        bracketMatching(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        syntaxHighlighting(highlight),
        languageConfig.of(languageSupport(languageRef.current)),
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
        attributes.of(
          contentAttributes(
            attributesRef.current.label,
            attributesRef.current.invalid,
            attributesRef.current.describedBy,
          ),
        ),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          const next = update.state.doc.toString();
          appliedValue.current = next;
          onChangeRef.current?.(next);
        }),
        editorTheme,
      ],
    });
    const instance = new EditorView({ state, parent: host.current });
    view.current = instance;
    if (diagnosticsRef.current.length) {
      instance.dispatch(
        setDiagnostics(
          instance.state,
          diagnosticSpecs(instance.state, diagnosticsRef.current),
        ),
      );
    }
    return () => {
      instance.destroy();
      view.current = null;
    };
  }, [readOnly, attributes, languageConfig]);

  useEffect(() => {
    const instance = view.current;
    if (!instance || appliedLanguage.current === language) return;
    appliedLanguage.current = language;
    instance.dispatch({
      effects: languageConfig.reconfigure(languageSupport(language)),
    });
  }, [language, languageConfig]);

  useEffect(() => {
    const instance = view.current;
    if (!instance) return;
    instance.dispatch({
      effects: attributes.reconfigure(
        contentAttributes(label, invalid, describedBy),
      ),
    });
  }, [attributes, label, invalid, describedBy]);

  useEffect(() => {
    const instance = view.current;
    if (!instance) return;
    instance.dispatch(
      setDiagnostics(
        instance.state,
        diagnosticSpecs(instance.state, diagnostics),
      ),
    );
  }, [diagnostics, value]);

  const resolvedMinHeight = height ?? minHeight;
  const resolvedMaxHeight = height ?? maxHeight;
  return (
    <Box
      ref={host}
      sx={{
        border: 1,
        borderColor: invalid ? "error.main" : borderVars.control,
        borderRadius: 1,
        overflow: "hidden",
        ...(height !== undefined
          ? { height, minHeight: height, maxHeight: height }
          : {}),
        maxHeight: resolvedMaxHeight,
        "--loom-editor-min-height":
          height !== undefined ? "0px" : `${resolvedMinHeight}px`,
        bgcolor: "background.paper",
        "& .cm-editor": {
          maxHeight: resolvedMaxHeight,
          ...(height !== undefined ? { height: "100%" } : {}),
        },
        ...(height !== undefined
          ? { "& .cm-scroller": { height: "100%", overflow: "auto" } }
          : {}),
        "& .cm-content:focus-visible": {
          outline: "2px solid var(--mui-palette-primary-main) !important",
          outlineOffset: "-2px",
        },
      }}
    />
  );
}
