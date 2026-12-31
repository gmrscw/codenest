/**
 * Live editing service.
 *
 * Browsers connect to the public WebSocket port with a short-lived ticket that the
 * API signed. The API drives rooms (broadcast, restore, access changes) through a
 * second, private HTTP port. Documents are stored through the API, so this service
 * never talks to the database.
 */
import { createServer, type IncomingMessage } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { Server, type Connection } from "@hocuspocus/server";
import { jwtVerify } from "jose";
import * as Y from "yjs";
import { readFiles, seedUpdate, writeFiles, type Files } from "./files.js";

const API_URL = process.env.API_URL ?? "http://localhost:8000";
const SECRET = process.env.INTERNAL_SECRET;
if (!SECRET) throw new Error("INTERNAL_SECRET is not set");
const PORT = Number(process.env.PORT ?? 1234);
const INTERNAL_PORT = Number(process.env.INTERNAL_PORT ?? 1235);
const key = new TextEncoder().encode(SECRET);

interface Context {
  user: { id: string; name: string };
}

async function api(path: string, init: RequestInit = {}, attempts = 1): Promise<any> {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(`${API_URL}/internal${path}`, {
        ...init,
        headers: { authorization: `Bearer ${SECRET}`, "content-type": "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`API answered ${response.status} for ${path}`);
      return await response.json();
    } catch (error) {
      if (attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
    }
  }
}

async function currentRole(room: string, userId: string): Promise<string | null> {
  return (await api(`/rooms/${room}/access/${userId}`, {}, 3))?.role ?? null;
}

async function applyAccess(room: string, connection: Connection<Context>): Promise<void> {
  const role = await currentRole(room, connection.context.user.id);
  if (role) connection.readOnly = role === "viewer";
  else connection.close({ code: 4403, reason: "access-removed" });
}

const server = new Server<Context>({
  name: "codenest",
  quiet: true,
  port: PORT,
  debounce: 1500,
  maxDebounce: 8000,
  websocketOptions: { maxPayload: 6 * 1024 * 1024 },

  async onAuthenticate({ token, documentName, connectionConfig }) {
    const { payload } = await jwtVerify(token, key, { audience: "sync", algorithms: ["HS256"] });
    if (payload.room !== documentName) throw new Error("This ticket is for another room");
    // The role may have changed since the ticket was signed, so ask for the current one.
    const role = await currentRole(documentName, payload.sub!);
    if (!role) throw new Error("This person no longer has access to the room");
    connectionConfig.readOnly = role === "viewer";
    return { user: { id: payload.sub!, name: String(payload.name) } };
  },

  // Loading a document takes a moment, and refreshAccess cannot see a connection until it is done.
  async connected({ documentName, connection }) {
    // The role was confirmed a moment ago, so a failed second look is no reason to disconnect.
    await applyAccess(documentName, connection).catch(console.error);
  },

  // Names shown on cursors come from the signed ticket, not from the browser.
  async beforeHandleAwareness({ states, context }) {
    if (!context?.user) return;
    for (const state of states.values()) state.user = { ...context.user };
  },

  async onLoadDocument({ document, documentName }) {
    const stored = await api(`/rooms/${documentName}/document`, {}, 3);
    if (!stored) throw new Error("Room not found");
    const update = stored.state
      ? new Uint8Array(Buffer.from(stored.state, "base64"))
      : seedUpdate(stored.files);
    Y.applyUpdate(document, update);
  },

  async onStoreDocument({ document, documentName }) {
    const body = JSON.stringify({
      state: Buffer.from(Y.encodeStateAsUpdate(document)).toString("base64"),
      files: readFiles(document),
    });
    await api(`/rooms/${documentName}/document`, { method: "PUT", body }, 5);
  },
});

const hocuspocus = server.hocuspocus;

async function refreshAccess(room: string): Promise<void> {
  const document = hocuspocus.documents.get(room);
  if (!document) return;
  for (const connection of [...document.connections.keys()]) await applyAccess(room, connection);
}

async function readBody(request: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
}

function authorised(request: IncomingMessage): boolean {
  const given = Buffer.from(request.headers.authorization ?? "");
  const wanted = Buffer.from(`Bearer ${SECRET}`);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

const internal = createServer(async (request, response) => {
  const reply = (status: number, body: unknown) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };
  try {
    if (request.url === "/health") return reply(200, { ok: true });
    if (!authorised(request)) return reply(401, { error: "Not authorised" });
    const [, , room, action] = (request.url ?? "").split("/");
    const document = hocuspocus.documents.get(room);

    if (action === "files" && request.method === "GET") {
      // Not open anywhere: the API already has the latest copy.
      return document ? reply(200, readFiles(document)) : reply(404, {});
    }
    if (action === "files" && request.method === "PUT") {
      const files = (await readBody(request)) as Files;
      const connection = await hocuspocus.openDirectConnection(room);
      await connection.transact((doc) => writeFiles(doc, files));
      await connection.disconnect();
      return reply(200, { ok: true });
    }
    if (action === "broadcast" && request.method === "POST") {
      document?.broadcastStateless(JSON.stringify(await readBody(request)));
      return reply(200, { ok: true });
    }
    if (action === "refresh-access" && request.method === "POST") {
      await refreshAccess(room);
      return reply(200, { ok: true });
    }
    reply(404, { error: "Unknown action" });
  } catch (error) {
    console.error(error);
    reply(500, { error: "Internal error" });
  }
});

await server.listen();
internal.listen(INTERNAL_PORT, () =>
  console.log(`Live sync on :${PORT}, internal control on :${INTERNAL_PORT}`),
);
