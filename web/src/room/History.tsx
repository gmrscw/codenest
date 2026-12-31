import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type * as Y from "yjs";
import { request, type VersionSummary } from "../api";
import { Dialog, timeAgo, useAction, useToast } from "../ui";
import { listFiles, textOf } from "./files";
import { editorFont, languageForPath, monaco } from "./monaco";

type Files = Record<string, string>;

export function History(props: {
  doc: Y.Doc;
  roomId: string;
  revision: number;
  canEdit: boolean;
}) {
  const [versions, setVersions] = useState<VersionSummary[] | null>(null);
  const [opened, setOpened] = useState<(VersionSummary & { files: Files }) | null>(null);
  const [act, busy] = useAction();
  const toast = useToast();
  const base = `/rooms/${props.roomId}/versions`;

  useEffect(() => {
    act(async () => setVersions(await request<VersionSummary[]>(base)));
  }, [act, base, props.revision]);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const label = new FormData(form).get("label");
    act(async () => {
      await request(base, "POST", { label });
      form.reset();
      toast("Version saved");
    });
  }

  return (
    <section className="panel" aria-label="Version history">
      <header className="panel-head">
        <h2>Version history</h2>
      </header>
      {props.canEdit && (
        <form className="save-version" onSubmit={save}>
          <input name="label" maxLength={100} placeholder="Name this version" aria-label="Version name" />
          <button className="small" disabled={busy}>
            Save version
          </button>
        </form>
      )}
      <ul className="versions">
        {versions?.map((version) => (
          <li key={version.id}>
            <button
              data-kind={version.kind}
              onClick={() => act(async () => setOpened(await request(`${base}/${version.id}`)))}
            >
              <span className="version-label">{version.label}</span>
              <small>
                {timeAgo(version.created_at)}
                {version.author && `, by ${version.author}`}
              </small>
            </button>
          </li>
        ))}
      </ul>
      {opened && (
        <CompareDialog
          version={opened}
          doc={props.doc}
          busy={busy}
          onClose={() => setOpened(null)}
          onRestore={
            props.canEdit
              ? () =>
                  act(async () => {
                    await request(`${base}/${opened.id}/restore`, "POST");
                    setOpened(null);
                    toast("Version restored. The previous state is saved in the history.");
                  })
              : undefined
          }
        />
      )}
    </section>
  );
}

function CompareDialog(props: {
  version: VersionSummary & { files: Files };
  doc: Y.Doc;
  busy: boolean;
  onClose: () => void;
  onRestore?: () => void;
}) {
  const { version, doc } = props;
  const container = useRef<HTMLDivElement>(null);

  // Compared with the project as it was when this dialog opened.
  const [current, changed] = useMemo(() => {
    const now: Files = Object.fromEntries(
      listFiles(doc).map(({ id, path }) => [path, textOf(doc, id)?.toString() ?? ""]),
    );
    const paths = new Set([...Object.keys(version.files), ...Object.keys(now)]);
    return [now, [...paths].filter((path) => version.files[path] !== now[path]).sort()] as const;
  }, [version, doc]);
  const [path, setPath] = useState(changed[0]);

  useEffect(() => {
    if (!path) return;
    const language = languageForPath(path);
    const original = monaco.editor.createModel(version.files[path] ?? "", language);
    const modified = monaco.editor.createModel(current[path] ?? "", language);
    const editor = monaco.editor.createDiffEditor(container.current!, {
      ...editorFont,
      theme: "codenest",
      readOnly: true,
      renderGutterMenu: false,
      automaticLayout: true,
      renderSideBySide: window.innerWidth > 900,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
    });
    editor.setModel({ original, modified });
    return () => {
      editor.dispose();
      original.dispose();
      modified.dispose();
    };
  }, [path, version, current]);

  const note = (name: string) =>
    !(name in current) ? " (deleted since)" : !(name in version.files) ? " (added since)" : "";

  return (
    <Dialog title={version.label} onClose={props.onClose} wide>
      {changed.length === 0 ? (
        <p>This version is identical to the project as it is now.</p>
      ) : (
        <>
          <div className="compare-bar">
            <select aria-label="File" value={path} onChange={(event) => setPath(event.target.value)}>
              {changed.map((name) => (
                <option key={name} value={name}>
                  {name + note(name)}
                </option>
              ))}
            </select>
            <span className="muted">This version compared with the project now</span>
            <span className="spacer" />
            {props.onRestore && (
              <button className="primary" disabled={props.busy} onClick={props.onRestore}>
                Restore this version
              </button>
            )}
          </div>
          <div className="diff-host" ref={container} />
        </>
      )}
    </Dialog>
  );
}
