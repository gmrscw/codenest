import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import type { HocuspocusProvider } from "@hocuspocus/provider";
import { MonacoBinding } from "y-monaco";
import * as Y from "yjs";
import { colorFor } from "../ui";
import { textOf, type FileEntry } from "./files";
import { editorFont, languageForPath, monaco } from "./monaco";

export interface EditorHandle {
  /** Text for the assistant: the open file and whatever is selected in it. */
  read(): { code: string; selection: string };
  insert(text: string): void;
  replaceAll(text: string): void;
  /** Scrolls to where someone is typing, if they are in the open file. */
  revealPeer(clientId: number): void;
}

const LABEL_TIME = 3000;

interface OpenFile {
  text: Y.Text;
  model: monaco.editor.ITextModel;
  undo: Y.UndoManager;
  view: monaco.editor.ICodeEditorViewState | null;
}

export function CodeEditor(props: {
  ref: Ref<EditorHandle>;
  provider: HocuspocusProvider;
  file: FileEntry;
  readOnly: boolean;
  onRun: () => void;
  onSave: () => void;
  onCursor: (line: number, column: number) => void;
}) {
  const { provider, file, readOnly } = props;
  const container = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor>(null);
  const opened = useRef(new Map<string, OpenFile>());
  const callbacks = useRef(props);
  callbacks.current = props;

  useEffect(() => {
    const files = opened.current;
    const instance = monaco.editor.create(container.current!, {
      ...editorFont,
      model: null,
      theme: "codenest",
      automaticLayout: true,
      minimap: { enabled: window.innerWidth > 1300 },
      padding: { top: 12 },
      scrollBeyondLastLine: false,
      smoothScrolling: true,
      tabSize: 4,
      bracketPairColorization: { enabled: true },
      fixedOverflowWidgets: true,
    });
    editor.current = instance;
    // Widths measured before the web font arrives would misplace the cursor.
    document.fonts.ready.then(() => monaco.editor.remeasureFonts());
    const { CtrlCmd } = monaco.KeyMod;
    instance.addCommand(CtrlCmd | monaco.KeyCode.Enter, () => callbacks.current.onRun());
    instance.addCommand(CtrlCmd | monaco.KeyCode.KeyS, () => callbacks.current.onSave());
    instance.onDidChangeCursorPosition(({ position }) =>
      callbacks.current.onCursor(position.lineNumber, position.column),
    );
    return () => {
      instance.dispose();
      for (const { model, undo } of files.values()) {
        undo.destroy();
        model.dispose();
      }
      files.clear();
    };
  }, []);

  useEffect(() => {
    const instance = editor.current!;
    const text = textOf(provider.document, file.id);
    if (!text) return;

    let entry = opened.current.get(file.id);
    if (entry && entry.text !== text) {
      entry.undo.destroy();
      entry.model.dispose();
      entry = undefined;
    }
    if (!entry) {
      const model = monaco.editor.createModel(text.toString(), languageForPath(file.path));
      model.setEOL(monaco.editor.EndOfLineSequence.LF);
      const undo = new Y.UndoManager(text, { trackedOrigins: new Set() });
      // Undo only your own typing: Monaco's own history would also undo other people's.
      Object.assign(model, { undo: () => undo.undo(), redo: () => undo.redo() });
      entry = { text, model, undo, view: null };
      opened.current.set(file.id, entry);
    }
    const { model, undo } = entry;
    const current = entry;

    instance.setModel(model);
    const binding = new MonacoBinding(text, model, new Set([instance]), provider.awareness);
    undo.addTrackedOrigin(binding);
    instance.restoreViewState(current.view);
    if (window.innerWidth > 900) instance.focus();
    const position = instance.getPosition();
    if (position) callbacks.current.onCursor(position.lineNumber, position.column);

    return () => {
      current.view = instance.saveViewState();
      undo.removeTrackedOrigin(binding);
      binding.destroy();
      if (instance.getModel() === model) instance.setModel(null);
    };
    // Renaming keeps the same file open, so the path is handled separately below.
  }, [provider, file.id]);

  useEffect(() => {
    const model = opened.current.get(file.id)?.model;
    if (model) monaco.editor.setModelLanguage(model, languageForPath(file.path));
  }, [file.id, file.path]);

  useEffect(() => {
    editor.current!.updateOptions({ readOnly, domReadOnly: readOnly });
  }, [readOnly]);

  useImperativeHandle(props.ref, () => {
    const replace = (range: monaco.IRange, text: string) => {
      const instance = editor.current!;
      instance.executeEdits("assistant", [{ range, text, forceMoveMarkers: true }]);
      instance.focus();
    };
    return {
      read() {
        const model = editor.current?.getModel();
        const range = editor.current?.getSelection();
        return {
          code: model?.getValue() ?? "",
          selection: model && range ? model.getValueInRange(range) : "",
        };
      },
      insert(text) {
        const range = editor.current?.getSelection();
        if (range) replace(range, text);
      },
      replaceAll(text) {
        const model = editor.current?.getModel();
        if (model) replace(model.getFullModelRange(), text);
      },
      revealPeer(clientId) {
        const model = editor.current?.getModel();
        const head = provider.awareness!.getStates().get(clientId)?.selection?.head;
        const place = head && Y.createAbsolutePositionFromRelativePosition(head, provider.document);
        if (model && place && place.type === opened.current.get(file.id)?.text) {
          editor.current!.revealPositionInCenter(model.getPositionAt(place.index));
        }
      },
    };
  }, [provider, file.id]);

  return (
    <>
      <PeerStyles provider={provider} />
      <div className="monaco-host" ref={container} />
    </>
  );
}

/** Colors and name labels for other people's cursors. A label shows while its owner is active. */
function PeerStyles({ provider }: { provider: HocuspocusProvider }) {
  const style = useRef<HTMLStyleElement>(null);
  useEffect(() => {
    const awareness = provider.awareness!;
    const moved = new Map<number, { place: string; at: number }>();
    let timer: number;
    const update = () => {
      clearTimeout(timer);
      let css = "";
      let anyShown = false;
      awareness.getStates().forEach((state, clientId) => {
        if (clientId === provider.document.clientID || !state.user?.id) return;
        const place = JSON.stringify(state.selection ?? null);
        if (moved.get(clientId)?.place !== place) moved.set(clientId, { place, at: Date.now() });
        const shown = Date.now() - moved.get(clientId)!.at < LABEL_TIME;
        anyShown ||= shown;

        const color = colorFor(String(state.user.id));
        // Escape every character, so that a name can never end the CSS string.
        const name = [...String(state.user.name)]
          .map((char) => `\\${char.codePointAt(0)!.toString(16)} `)
          .join("");
        const head = `.yRemoteSelectionHead-${clientId}`;
        css += `.yRemoteSelection-${clientId}{background:${color}40}
${head}{border-color:${color}}
${head}::after{background:${color}}
${head}${shown ? "" : ":hover"}::after{content:"${name}";padding:0 5px}\n`;
      });
      if (style.current && style.current.textContent !== css) style.current.textContent = css;
      if (anyShown) timer = window.setTimeout(update, 500);
    };
    update();
    awareness.on("change", update);
    return () => {
      clearTimeout(timer);
      awareness.off("change", update);
    };
  }, [provider]);
  return <style ref={style} />;
}
