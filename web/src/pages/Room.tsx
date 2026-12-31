import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Code,
  Files,
  Globe,
  History as HistoryIcon,
  Lock,
  MessageSquare,
  Play,
  SquareTerminal,
  UserPlus,
  X,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { request, type AppConfig, type User } from "../api";
import { Assistant, type AssistantHandle } from "../room/Assistant";
import { Chat } from "../room/Chat";
import { CodeEditor, type EditorHandle } from "../room/CodeEditor";
import { Explorer } from "../room/Explorer";
import { History } from "../room/History";
import { languageForPath, monaco } from "../room/monaco";
import { describeRun, OutputPanel } from "../room/OutputPanel";
import { ShareDialog } from "../room/ShareDialog";
import { useRoom, type Connection, type Peer } from "../room/useRoom";
import { Avatar, IconButton, Notice, useToast } from "../ui";

const RUNNABLE = /\.(py|js|mjs|cjs|ts|c|cpp|cc|cxx)$/i;

const connectionText: Record<Connection, string> = {
  connecting: "Connecting",
  syncing: "Saving",
  saved: "All changes saved",
  offline: "Offline. Your changes will sync when you reconnect",
};

/** On a phone only one of these is visible at a time. */
type View = "files" | "history" | "code" | "output" | "chat" | "ai";

export default function RoomPage({ roomId, user }: { roomId: string; user: User }) {
  const live = useRoom(roomId, user);
  const { room, provider, files, peers } = live;
  const navigate = useNavigate();
  const toast = useToast();

  const [tabs, setTabs] = useState<string[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [view, setView] = useState<View>("code");
  const [left, setLeft] = useState<"files" | "history" | null>("files");
  const [right, setRight] = useState<"chat" | "ai" | null>("chat");
  const [stdin, setStdin] = useState("");
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [sharing, setSharing] = useState(false);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [seen, setSeen] = useState(0);
  const editor = useRef<EditorHandle>(null);
  const assistant = useRef<AssistantHandle>(null);

  const active = files.find((file) => file.id === activeId) ?? null;
  const canEdit = room?.role === "owner" || room?.role === "editor";
  const running = live.run.status === "running";
  const chatOpen = window.innerWidth > 900 ? right === "chat" : view === "chat";

  useEffect(() => {
    request<AppConfig>("/config").then(setConfig, () => setConfig({ ai_enabled: false, ai_model: null }));
  }, []);

  useEffect(() => {
    document.title = room ? `${room.name} - Codenest` : "Codenest";
    return () => void (document.title = "Codenest");
  }, [room?.name]);

  // Close tabs of files that someone deleted, and always keep something open.
  useEffect(() => {
    const exists = (id: string) => files.some((file) => file.id === id);
    setTabs((open) => (open.every(exists) ? open : open.filter(exists)));
    if (files.length && (!activeId || !exists(activeId))) {
      const start = files.find((file) => /(^|\/)main\.\w+$/.test(file.path)) ?? files[0];
      const next = tabs.find(exists) ?? start.id;
      setActiveId(next);
      setTabs((open) => (open.includes(next) ? open : [...open, next]));
    }
  }, [files, activeId, tabs]);

  useEffect(() => {
    provider?.awareness?.setLocalStateField("file", activeId);
  }, [provider, activeId]);

  useEffect(() => {
    if (chatOpen) setSeen(live.messages.length);
  }, [chatOpen, live.messages.length]);

  const open = useCallback((id: string) => {
    setTabs((all) => (all.includes(id) ? all : [...all, id]));
    setActiveId(id);
    setView("code");
  }, []);

  function closeTab(id: string) {
    const index = tabs.indexOf(id);
    const rest = tabs.filter((tab) => tab !== id);
    if (!rest.length) return;
    setTabs(rest);
    if (id === activeId) setActiveId(rest[Math.max(0, index - 1)]);
  }

  function run() {
    if (!active || running) return;
    if (!canEdit) return toast("Only editors can run code in this room", true);
    if (!RUNNABLE.test(active.path)) {
      return toast("Codenest can run Python, JavaScript, TypeScript, C and C++ files", true);
    }
    setView("output");
    live.runFile(active.path, stdin);
  }

  function visit(peer: Peer) {
    if (!peer.file) return;
    open(peer.file);
    // Give the editor a moment to show the other file first.
    setTimeout(() => editor.current?.revealPeer(peer.clientId), 80);
  }

  function debug() {
    setRight("ai");
    setView("ai");
    assistant.current?.ask("debug");
  }

  const lastOutput = useMemo(() => {
    if (live.run.status !== "done") return "";
    const { result } = live.run;
    return `${result.path}: ${describeRun(result)}\n${result.output.map((part) => part.text).join("")}`;
  }, [live.run]);

  if (live.error) {
    return (
      <Notice title="This room is not available" text={live.error}>
        <button onClick={() => navigate("/")}>Go to your rooms</button>
      </Notice>
    );
  }
  if (!room || !provider || !live.ready) return <Notice title="Opening the room" />;

  const unread = Math.max(0, live.messages.length - seen);
  const people = [...new Map(peers.map((peer) => [peer.user.id, peer])).values()].filter(
    (peer) => peer.user.id !== user.id,
  );
  const nav = [
    { id: "files", label: "Files", icon: Files },
    { id: "history", label: "Version history", icon: HistoryIcon },
    { id: "code", label: "Code", icon: Code, phoneOnly: true },
    { id: "output", label: "Output", icon: SquareTerminal, phoneOnly: true },
    { id: "chat", label: "Chat", icon: MessageSquare, badge: unread },
    { id: "ai", label: "AI assistant", icon: Bot },
  ] as const;

  function navigateTo(id: View) {
    setView(id);
    if (id === "files" || id === "history") {
      setLeft(left === id && window.innerWidth > 900 ? null : id);
    }
    if (id === "chat" || id === "ai") {
      setRight(right === id && window.innerWidth > 900 ? null : id);
    }
  }

  return (
    <div className="room" data-view={view}>
      <header className="room-head">
        <Link to="/" className="home" title="Your rooms" aria-label="Your rooms">
          <img src="/icon.svg" alt="" width="28" height="28" />
        </Link>
        <h1>{room.name}</h1>
        {room.visibility === "public" ? (
          <Globe size={16} aria-label="Public room" className="muted" />
        ) : (
          <Lock size={16} aria-label="Private room" className="muted" />
        )}
        <span className="spacer" />
        <div className="people">
          {people.slice(0, 6).map((peer) => (
            <button
              key={peer.user.id}
              className="person"
              title={`Go to ${peer.user.name}`}
              aria-label={`Go to ${peer.user.name}`}
              onClick={() => visit(peer)}
            >
              <Avatar id={peer.user.id} name={peer.user.name} />
            </button>
          ))}
          {people.length > 6 && <span className="muted">+{people.length - 6}</span>}
        </div>
        <button onClick={() => setSharing(true)}>
          <UserPlus size={16} /> <span className="wide-only">Share</span>
        </button>
        <button
          className="primary"
          onClick={run}
          disabled={!active || running || !canEdit}
          title="Run the open file (Ctrl+Enter)"
        >
          <Play size={16} /> {running ? "Running" : "Run"}
        </button>
      </header>

      <nav className="rail" aria-label="Panels">
        {nav.map((item) => {
          const onDesktop = item.id === left || item.id === right;
          return (
            <span
              key={item.id}
              className={"phoneOnly" in item ? "phone-only" : undefined}
              data-current={view === item.id}
              data-open={onDesktop}
            >
              <IconButton
                label={item.label}
                badge={"badge" in item ? item.badge : 0}
                onClick={() => navigateTo(item.id)}
              >
                <item.icon size={21} />
              </IconButton>
            </span>
          );
        })}
      </nav>

      <aside className="left" hidden={!left}>
        {left === "history" ? (
          <History
            doc={provider.document}
            roomId={roomId}
            revision={live.versionsRevision}
            canEdit={canEdit}
          />
        ) : (
          <Explorer
            doc={provider.document}
            roomId={roomId}
            files={files}
            peers={peers}
            activeId={activeId}
            canEdit={canEdit}
            onOpen={open}
          />
        )}
      </aside>

      <main className="editor">
        <div className="editor-tabs">
          {tabs.map((id) => {
            const file = files.find((item) => item.id === id);
            if (!file) return null;
            return (
              <div key={id} className="editor-tab" data-active={id === activeId}>
                <button onClick={() => setActiveId(id)} title={file.path}>
                  {file.path.split("/").at(-1)}
                </button>
                {tabs.length > 1 && (
                  <button aria-label={`Close ${file.path}`} onClick={() => closeTab(id)}>
                    <X size={14} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {active ? (
          <CodeEditor
            ref={editor}
            provider={provider}
            file={active}
            readOnly={!canEdit}
            onRun={run}
            onSave={() => toast("Everything is saved as you type. Use Version history to keep a named copy.")}
            onCursor={(line, column) => setCursor({ line, column })}
          />
        ) : (
          <p className="empty">There are no files. Add one in the Files panel.</p>
        )}
      </main>

      <OutputPanel run={live.run} stdin={stdin} onStdin={setStdin} onDebug={debug} />

      <aside className="right" hidden={!right}>
        <div hidden={right !== "chat"} className="side">
          <header className="panel-head">
            <h2>Chat</h2>
          </header>
          <Chat messages={live.messages} userId={user.id} onSend={live.sendMessage} />
        </div>
        <div hidden={right !== "ai"} className="side">
          <header className="panel-head">
            <h2>AI assistant</h2>
          </header>
          <Assistant
            ref={assistant}
            roomId={roomId}
            config={config}
            path={active?.path ?? ""}
            canEdit={canEdit}
            getContext={() => ({
              ...(editor.current?.read() ?? { code: "", selection: "" }),
              output: lastOutput,
            })}
            onInsert={(text) => editor.current?.insert(text)}
            onReplaceFile={(text) => editor.current?.replaceAll(text)}
          />
        </div>
      </aside>

      <footer className="status">
        <span data-connection={live.connection} role="status">
          {connectionText[live.connection]}
        </span>
        <span className="spacer" />
        {!canEdit && <span>View only</span>}
        {active && (
          <>
            <span className="wide-only">
              Line {cursor.line}, column {cursor.column}
            </span>
            <span className="wide-only">{languageName(active.path)}</span>
          </>
        )}
      </footer>

      {sharing && (
        <ShareDialog
          room={room}
          user={user}
          onChange={live.setRoom}
          onClose={() => setSharing(false)}
        />
      )}
    </div>
  );
}

function languageName(path: string): string {
  const id = languageForPath(path);
  return monaco.languages.getLanguages().find((language) => language.id === id)?.aliases?.[0] ?? id;
}
