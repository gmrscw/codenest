import { useRef, useState, type ReactNode } from "react";
import { Download, FilePlus, FileUp, Folder, Pencil, Trash2 } from "lucide-react";
import type * as Y from "yjs";
import { colorFor, IconButton, useToast } from "../ui";
import { addFile, deleteFile, pathProblem, renameFile, type FileEntry } from "./files";
import type { Peer } from "./useRoom";

const MAX_UPLOAD = 500_000;

export function Explorer(props: {
  doc: Y.Doc;
  roomId: string;
  files: FileEntry[];
  peers: Peer[];
  activeId: string | null;
  canEdit: boolean;
  onOpen: (id: string) => void;
}) {
  const { doc, files, canEdit } = props;
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const upload = useRef<HTMLInputElement>(null);
  const toast = useToast();

  async function addUploads(list: FileList) {
    const known = [...files];
    for (const item of list) {
      const text = item.size > MAX_UPLOAD ? null : await item.text();
      if (text === null || text.includes("\0")) {
        toast(`${item.name} was skipped. Only text files up to 500 KB can be added.`, true);
        continue;
      }
      const problem = pathProblem(item.name, known);
      if (problem) {
        toast(`${item.name} was skipped. ${problem}.`, true);
        continue;
      }
      const id = addFile(doc, item.name, text.replace(/\r\n?/g, "\n"));
      known.push({ id, path: item.name });
      props.onOpen(id);
    }
  }

  function remove(file: FileEntry) {
    if (confirm(`Delete ${file.path} for everyone in this room?`)) deleteFile(doc, file.id);
  }

  const rows: ReactNode[] = [];
  const shownFolders = new Set<string>();
  for (const file of files) {
    const parts = file.path.split("/");
    for (let depth = 0; depth < parts.length - 1; depth++) {
      const folder = parts.slice(0, depth + 1).join("/");
      if (shownFolders.has(folder)) continue;
      shownFolders.add(folder);
      rows.push(
        <li key={`folder:${folder}`} className="folder" style={{ paddingLeft: 14 + depth * 14 }}>
          <Folder size={15} aria-hidden /> {parts[depth]}
        </li>,
      );
    }
    const here = props.peers.filter((peer) => peer.file === file.id);
    rows.push(
      <li key={file.id} className="file" data-active={file.id === props.activeId}>
        {editing === file.id ? (
          <PathInput
            initial={file.path}
            check={(path) => pathProblem(path, files, file.id)}
            onDone={(path) => {
              if (path) renameFile(doc, file.id, path);
              setEditing(null);
            }}
          />
        ) : (
          <>
            <button
              className="file-open"
              style={{ paddingLeft: 14 + (parts.length - 1) * 14 }}
              aria-current={file.id === props.activeId}
              onClick={() => props.onOpen(file.id)}
            >
              <span className="file-name">{parts.at(-1)}</span>
              {here.map((peer) => (
                <span
                  key={peer.clientId}
                  className="dot"
                  title={`${peer.user.name} is here`}
                  style={{ background: colorFor(peer.user.id) }}
                />
              ))}
            </button>
            {canEdit && (
              <span className="file-actions">
                <IconButton label={`Rename ${file.path}`} onClick={() => setEditing(file.id)}>
                  <Pencil size={14} />
                </IconButton>
                <IconButton label={`Delete ${file.path}`} onClick={() => remove(file)}>
                  <Trash2 size={14} />
                </IconButton>
              </span>
            )}
          </>
        )}
      </li>,
    );
  }

  return (
    <section className="panel" aria-label="Files">
      <header className="panel-head">
        <h2>Files</h2>
        {canEdit && (
          <>
            <IconButton label="New file" onClick={() => setEditing("new")}>
              <FilePlus size={17} />
            </IconButton>
            <IconButton label="Upload files" onClick={() => upload.current!.click()}>
              <FileUp size={17} />
            </IconButton>
          </>
        )}
        <a
          className="icon-button"
          href={`/api/rooms/${props.roomId}/export`}
          download
          title="Download project"
          aria-label="Download project"
        >
          <Download size={17} />
        </a>
        <input
          ref={upload}
          type="file"
          multiple
          hidden
          onChange={async (event) => {
            const input = event.currentTarget;
            if (input.files) await addUploads(input.files);
            input.value = "";
          }}
        />
      </header>
      <ul className="file-list">
        {editing === "new" && (
          <li className="file">
            <PathInput
              initial=""
              check={(path) => pathProblem(path, files)}
              onDone={(path) => {
                if (path) props.onOpen(addFile(doc, path));
                setEditing(null);
              }}
            />
          </li>
        )}
        {rows}
      </ul>
      {files.length === 0 && editing !== "new" && (
        <p className="empty">
          This project has no files.{canEdit && " Add one with the New file button above."}
        </p>
      )}
    </section>
  );
}

function PathInput(props: {
  initial: string;
  check: (path: string) => string | null;
  onDone: (path: string | null) => void;
}) {
  const [value, setValue] = useState(props.initial);
  const [problem, setProblem] = useState<string | null>(null);
  const finished = useRef(false);

  function finish(path: string | null) {
    if (finished.current) return;
    finished.current = true;
    props.onDone(path);
  }
  function submit() {
    const path = value.trim();
    if (path === props.initial) return finish(null);
    const found = props.check(path);
    if (found) setProblem(found);
    else finish(path);
  }
  return (
    <form
      className="path-input"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <input
        autoFocus
        aria-label="File name"
        placeholder="name.py or folder/name.py"
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
          setProblem(null);
        }}
        onKeyDown={(event) => event.key === "Escape" && finish(null)}
        onBlur={() => (value.trim() && !props.check(value.trim()) ? submit() : finish(null))}
      />
      {problem && <small className="error">{problem}</small>}
    </form>
  );
}
