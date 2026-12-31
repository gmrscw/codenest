/**
 * How a project is laid out inside the shared Yjs document:
 *
 *   doc.getMap("files"): fileId -> Y.Map { path: string, content: Y.Text }
 *
 * Keying by id rather than path lets people rename a file while others type in it.
 */
import * as Y from "yjs";

export type Files = Record<string, string>;
type FileMap = Y.Map<Y.Map<unknown>>;

const filesOf = (doc: Y.Doc): FileMap => doc.getMap("files");

function newFile(path: string, text: string): Y.Map<unknown> {
  const file = new Y.Map<unknown>();
  file.set("path", path);
  file.set("content", new Y.Text(text));
  return file;
}

/** Two people can create the same path at once; the later one gets a " (2)" suffix. */
function freePath(path: string, taken: Files): string {
  if (!(path in taken)) return path;
  const dot = path.lastIndexOf(".");
  const cut = dot > path.lastIndexOf("/") + 1 ? dot : path.length;
  for (let n = 2; ; n++) {
    const candidate = `${path.slice(0, cut)} (${n})${path.slice(cut)}`;
    if (!(candidate in taken)) return candidate;
  }
}

export function readFiles(doc: Y.Doc): Files {
  const result: Files = Object.create(null);
  const ids = [...filesOf(doc).keys()].sort();
  for (const id of ids) {
    const file = filesOf(doc).get(id);
    const path = file?.get("path");
    const content = file?.get("content");
    if (typeof path !== "string" || !path || !(content instanceof Y.Text)) continue;
    result[freePath(path, result)] = content.toString();
  }
  return result;
}

/** The first state of a new project. Always yields the same update for the same files. */
export function seedUpdate(files: Files): Uint8Array {
  const doc = new Y.Doc();
  doc.clientID = 1;
  doc.transact(() => {
    Object.keys(files)
      .sort()
      .forEach((path, index) => filesOf(doc).set(`seed-${index}`, newFile(path, files[path])));
  });
  return Y.encodeStateAsUpdate(doc);
}

/** Replace only the part that differs, so cursors elsewhere in the file stay put. */
function setText(text: Y.Text, next: string): void {
  const current = text.toString();
  if (current === next) return;
  const shortest = Math.min(current.length, next.length);
  let start = 0;
  while (start < shortest && current[start] === next[start]) start++;
  let end = 0;
  while (
    end < shortest - start &&
    current[current.length - 1 - end] === next[next.length - 1 - end]
  ) {
    end++;
  }
  // An emoji is two code units. Never cut between them, or Yjs replaces the halves with "�".
  if (start > 0 && /[\uD800-\uDBFF]/.test(current[start - 1])) start--;
  if (end > 0 && /[\uDC00-\uDFFF]/.test(current[current.length - end])) end--;
  text.delete(start, current.length - start - end);
  text.insert(start, next.slice(start, next.length - end));
}

/** Make the live document match a saved version. */
export function writeFiles(doc: Y.Doc, files: Files): void {
  const map = filesOf(doc);
  const remaining = new Map(Object.entries(files));
  for (const id of [...map.keys()].sort()) {
    const file = map.get(id)!;
    const path = file.get("path") as string;
    const content = file.get("content");
    if (remaining.has(path) && content instanceof Y.Text) {
      setText(content, remaining.get(path)!);
      remaining.delete(path);
    } else {
      map.delete(id);
    }
  }
  for (const [path, text] of remaining) {
    map.set(crypto.randomUUID(), newFile(path, text));
  }
}
