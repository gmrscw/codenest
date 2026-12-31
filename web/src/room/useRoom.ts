import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HocuspocusProvider } from "@hocuspocus/provider";
import * as Y from "yjs";
import {
  ApiError,
  request,
  type ChatMessage,
  type RoomDetails,
  type RunResult,
  type User,
} from "../api";
import { listFiles, watchFiles, type FileEntry } from "./files";

export interface Peer {
  clientId: number;
  user: { id: string; name: string };
  file: string | null;
}

export type RunState =
  | { status: "idle" }
  | { status: "running"; by: string; path: string }
  | { status: "failed"; by: string; path: string; error: string }
  | { status: "done"; result: RunResult };

export type Connection = "connecting" | "syncing" | "saved" | "offline";

type RoomEvent =
  | { type: "room-changed" | "versions-changed" }
  | { type: "message"; data: ChatMessage }
  | { type: "run-started"; data: { by: string; path: string } }
  | { type: "run-failed"; data: { by: string; path: string; error: string } }
  | { type: "run-finished"; data: RunResult };

const addMessage = (list: ChatMessage[], message: ChatMessage) =>
  list.some((known) => known.id === message.id) ? list : [...list, message];

/** Owns the live connection to a room and everything that arrives through it. */
export function useRoom(roomId: string, user: User) {
  const [room, setRoom] = useState<RoomDetails | null>(null);
  const [error, setError] = useState("");
  const [provider, setProvider] = useState<HocuspocusProvider | null>(null);
  const [ready, setReady] = useState(false);
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [peers, setPeers] = useState<Peer[]>([]);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [unsynced, setUnsynced] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [run, setRun] = useState<RunState>({ status: "idle" });
  const [versionsRevision, setVersionsRevision] = useState(0);
  const blocked = useRef(false);
  const ownRun = useRef(false);

  const reload = useCallback(async () => {
    try {
      setRoom(await request<RoomDetails>(`/rooms/${roomId}`));
    } catch (failure) {
      const { status, message } = failure as ApiError;
      // Anything else is a hiccup; the connection keeps retrying by itself.
      if ([401, 404, 422].includes(status)) {
        blocked.current = true;
        setError(message);
      }
    }
  }, [roomId]);

  const loadMessages = useCallback(async () => {
    const list = await request<ChatMessage[]>(`/rooms/${roomId}/messages`).catch(() => null);
    if (list) setMessages(list);
  }, [roomId]);

  useEffect(() => {
    const doc = new Y.Doc();
    let retry: number;
    const live = new HocuspocusProvider({
      url: `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/sync`,
      name: roomId,
      document: doc,
      token: async () =>
        (await request<{ ticket: string }>(`/rooms/${roomId}/ticket`, "POST")).ticket,
      onAuthenticated: () => {
        // Also runs after a reconnect, when events may have been missed.
        reload();
        loadMessages();
        setVersionsRevision((n) => n + 1);
        // Someone else's run may have ended meanwhile. Your own still reports back over HTTP.
        if (!ownRun.current) {
          setRun((last) => (last.status === "running" ? { status: "idle" } : last));
        }
      },
      onAuthenticationFailed: async () => {
        await reload();
        if (!blocked.current) retry = window.setTimeout(() => live.authenticate(), 3000);
      },
      onStatus: ({ status }) => setConnected(status === "connected"),
      onSynced: () => setReady(true),
      onUnsyncedChanges: ({ number }) => setUnsynced(number > 0),
      onClose: ({ event }) => {
        if (event.reason === "access-removed") reload();
      },
      onStateless: ({ payload }) => {
        const event = JSON.parse(payload) as RoomEvent;
        if (event.type === "room-changed") reload();
        if (event.type === "versions-changed") setVersionsRevision((n) => n + 1);
        if (event.type === "message") setMessages((list) => addMessage(list, event.data));
        if (event.type === "run-started") setRun({ status: "running", ...event.data });
        if (event.type === "run-failed") setRun({ status: "failed", ...event.data });
        if (event.type === "run-finished") setRun({ status: "done", result: event.data });
      },
    });
    const awareness = live.awareness!;
    awareness.setLocalStateField("user", { id: user.id, name: user.name });

    // Awareness changes with every cursor move; only pass on what the interface shows.
    let shown = "";
    const updatePeers = () => {
      const next: Peer[] = [];
      awareness.getStates().forEach((state, clientId) => {
        if (clientId !== doc.clientID && state.user?.id) {
          next.push({ clientId, user: state.user, file: state.file ?? null });
        }
      });
      const key = JSON.stringify(next);
      if (key !== shown) {
        shown = key;
        setPeers(next);
      }
    };
    awareness.on("change", updatePeers);
    const updateFiles = () => setFiles(listFiles(doc));
    const unwatch = watchFiles(doc, updateFiles);
    setProvider(live);

    return () => {
      clearTimeout(retry);
      unwatch();
      live.destroy();
      doc.destroy();
      setProvider(null);
      setReady(false);
    };
  }, [roomId, user, reload, loadMessages]);

  // The run result also comes back over HTTP, in case the live event is lost.
  const runFile = useCallback(
    async (path: string, stdin: string) => {
      ownRun.current = true;
      setRun({ status: "running", by: user.name, path });
      try {
        const result = await request<RunResult>(`/rooms/${roomId}/run`, "POST", { path, stdin });
        setRun({ status: "done", result });
      } catch (failure) {
        setRun({ status: "failed", by: user.name, path, error: (failure as Error).message });
      } finally {
        ownRun.current = false;
      }
    },
    [roomId, user.name],
  );

  const sendMessage = useCallback(
    async (body: string) => {
      const sent = await request<ChatMessage>(`/rooms/${roomId}/messages`, "POST", { body });
      setMessages((list) => addMessage(list, sent));
    },
    [roomId],
  );

  const connection: Connection =
    connected === null || (connected && !ready)
      ? "connecting"
      : !connected
        ? "offline"
        : unsynced
          ? "syncing"
          : "saved";

  return useMemo(
    () => ({
      room, setRoom, error, provider, ready, files, peers, connection,
      messages, sendMessage, run, runFile, versionsRevision,
    }),
    [room, error, provider, ready, files, peers, connection, messages, sendMessage, run, runFile, versionsRevision],
  ); // prettier-ignore
}

export type LiveRoom = ReturnType<typeof useRoom>;
