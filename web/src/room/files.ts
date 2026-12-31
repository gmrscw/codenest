/** The project inside the shared document. Layout is described in sync/src/files.ts. */
import * as Y from "yjs";

export interface FileEntry {
  id: string;
  path: string;
}

const filesOf = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>("files");

export function listFiles(doc: Y.Doc): FileEntry[] {
  return [...filesOf(doc).entries()]
    .map(([id, file]) => ({ id, path: String(file.get("path") ?? "") }))
    .filter((file) => file.path)
    .sort((a, b) => a.path.localeCompare(b.path));
}

export function textOf(doc: Y.Doc, id: string | null): Y.Text | undefined {
  const content = id ? filesOf(doc).get(id)?.get("content") : undefined;
  return content instanceof Y.Text ? content : undefined;
}

export function addFile(doc: Y.Doc, path: string, text = ""): string {
  const id = crypto.randomUUID?.() ?? `${doc.clientID}-${Date.now()}-${Math.random()}`;
  const file = new Y.Map<unknown>();
  file.set("path", path);
  file.set("content", new Y.Text(text));
  filesOf(doc).set(id, file);
  return id;
}

export function renameFile(doc: Y.Doc, id: string, path: string): void {
  filesOf(doc).get(id)?.set("path", path);
}

export function deleteFile(doc: Y.Doc, id: string): void {
  filesOf(doc).delete(id);
}

/** Calls back when files are added, renamed or removed, but not on every keystroke. */
export function watchFiles(doc: Y.Doc, onChange: () => void): () => void {
  const files = filesOf(doc);
  const observer = (events: Y.YEvent<any>[]) => {
    if (events.some((event) => !(event.target instanceof Y.Text))) onChange();
  };
  files.observeDeep(observer);
  return () => files.unobserveDeep(observer);
}

/** Returns what is wrong with a path, or null if it can be used. */
export function pathProblem(path: string, files: FileEntry[], ownId?: string): string | null {
  if (!path) return "Type a file name";
  if (path.length > 200) return "This name is too long";
  if (!/^[\w\-. /()+@#]+$/u.test(path)) return "Use letters, numbers, spaces and . _ - / only";
  const parts = path.split("/");
  if (parts.some((part) => !part.trim() || part === "." || part === "..")) {
    return "This is not a valid path";
  }
  const taken = files.some(
    (file) =>
      file.id !== ownId &&
      (file.path === path || file.path.startsWith(`${path}/`) || path.startsWith(`${file.path}/`)),
  );
  return taken ? "A file or folder with this name already exists" : null;
}
