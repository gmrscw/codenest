import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import CssWorker from "monaco-editor/esm/vs/language/css/css.worker?worker";
import HtmlWorker from "monaco-editor/esm/vs/language/html/html.worker?worker";
import JsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker";
import TsWorker from "monaco-editor/esm/vs/language/typescript/ts.worker?worker";

const workers: Record<string, new () => Worker> = {
  css: CssWorker,
  html: HtmlWorker,
  json: JsonWorker,
  typescript: TsWorker,
  javascript: TsWorker,
};
self.MonacoEnvironment = {
  getWorker: (_, label) => new (workers[label] ?? EditorWorker)(),
};

// Imports between project files cannot be resolved here, so report syntax errors only.
for (const defaults of [
  monaco.languages.typescript.typescriptDefaults,
  monaco.languages.typescript.javascriptDefaults,
]) {
  defaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false });
}

monaco.editor.defineTheme("codenest", {
  base: "vs-dark",
  inherit: true,
  rules: [
    { token: "comment", foreground: "7f929f", fontStyle: "italic" },
    { token: "keyword", foreground: "86d3c8" },
    { token: "string", foreground: "e6c17a" },
    { token: "number", foreground: "f2a68c" },
    { token: "type", foreground: "a9c7f2" },
    { token: "identifier", foreground: "e2e8ea" },
    { token: "delimiter", foreground: "b4c1c9" },
  ],
  colors: {
    "editor.background": "#1d2730",
    "editor.foreground": "#e2e8ea",
    "editorGutter.background": "#1d2730",
    "editorLineNumber.foreground": "#5e717f",
    "editorLineNumber.activeForeground": "#c3cfd6",
    "editor.lineHighlightBackground": "#232f3a",
    "editor.lineHighlightBorder": "#00000000",
    "editor.selectionBackground": "#3b5563",
    "editorCursor.foreground": "#86d3c8",
    "editorWidget.background": "#232f3a",
    "editorWidget.border": "#344452",
    "editorIndentGuide.background1": "#2b3945",
    "scrollbarSlider.background": "#4a5d6b66",
    "minimap.background": "#1d2730",
    "diffEditor.removedLineBackground": "#e58f8f1f",
    "diffEditor.removedTextBackground": "#e58f8f38",
    "diffEditor.insertedLineBackground": "#86d3c81f",
    "diffEditor.insertedTextBackground": "#86d3c833",
  },
});

export const editorFont = {
  fontFamily: "'Commit Mono', ui-monospace, monospace",
  fontSize: 14,
  lineHeight: 22,
};

export function languageForPath(path: string): string {
  const name = path.toLowerCase();
  const match = monaco.languages
    .getLanguages()
    .find((language) => language.extensions?.some((ext) => name.endsWith(ext)));
  return match?.id ?? "plaintext";
}

export { monaco };
