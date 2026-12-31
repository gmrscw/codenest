/** Starts the real service against a stand-in API and connects with an "editor" ticket. */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { SignJWT } from "jose";
import * as Y from "yjs";

const SECRET = "test-secret-that-is-long-enough-123";
const roles = new Map<string, (string | null)[]>(); // room -> answers, the last one repeating
const saved = new Map<string, Record<string, string>>();
let api: Server;
let service: ChildProcess;
let url: string;

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await new Promise((resolve) => probe.once("listening", resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

before(async () => {
  api = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const [, , , room, action] = request.url!.split("/");
    if (request.method === "PUT") saved.set(room, JSON.parse(body).files);
    const answers = roles.get(room)!;
    const reply =
      action === "access"
        ? { role: answers.length > 1 ? answers.shift() : answers[0] }
        : { state: null, files: { "main.py": "code" } };
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(reply));
  }).listen(0, "127.0.0.1");
  await new Promise((resolve) => api.once("listening", resolve));
  const [port, internalPort] = [await freePort(), await freePort()];
  url = `ws://127.0.0.1:${port}`;
  service = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    env: {
      ...process.env,
      API_URL: `http://127.0.0.1:${(api.address() as AddressInfo).port}`,
      INTERNAL_SECRET: SECRET,
      PORT: String(port),
      INTERNAL_PORT: String(internalPort),
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise((resolve) => service.stdout!.once("data", resolve));
});

after(() => {
  service.kill();
  api.close();
});

async function join(room: string, answers: (string | null)[]) {
  roles.set(room, answers);
  const token = await new SignJWT({ sub: "someone", name: "Someone", room, role: "editor" })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience("sync")
    .setExpirationTime("60s")
    .sign(new TextEncoder().encode(SECRET));
  const seen = { rejected: false, closed: "" };
  const provider = new HocuspocusProvider({
    url,
    name: room,
    token,
    onAuthenticationFailed: () => void (seen.rejected = true),
    onClose: ({ event }) => void (seen.closed ||= event.reason),
  });
  await sleep(1000);
  return { provider, seen };
}

function edit(provider: HocuspocusProvider): void {
  const [file] = provider.document.getMap<Y.Map<unknown>>("files").values();
  (file.get("content") as Y.Text).insert(0, "EDITED ");
}

test("an editor can edit", async () => {
  const { provider } = await join("editor", ["editor"]);
  edit(provider);
  await sleep(2500);
  provider.destroy();
  assert.deepEqual(saved.get("editor"), { "main.py": "EDITED code" });
});

test("a ticket stops working once its owner is removed", async () => {
  const { provider, seen } = await join("removed", [null]);
  provider.destroy();
  assert.equal(seen.rejected, true);
  assert.equal(provider.document.getMap("files").size, 0);
});

test("a ticket does not keep a role that was taken away", async () => {
  const { provider } = await join("demoted", ["viewer"]);
  edit(provider);
  await sleep(2500);
  provider.destroy();
  assert.equal(saved.get("demoted"), undefined);
});

test("someone removed while the document loads is disconnected", async () => {
  const { provider, seen } = await join("race", ["editor", null]);
  provider.destroy();
  assert.equal(seen.closed, "access-removed");
});
