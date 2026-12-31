# Codenest

A real-time code editor for writing, running and discussing code together in the browser.

![A Codenest room](docs/screenshot.png)

- Live editing with named cursors. Offline edits merge when you reconnect.
- The Monaco editor from VS Code, with tabs, folders, uploads and a zip download.
- Runs Python, JavaScript, TypeScript, C and C++ in locked-down containers. Everyone in the room sees the output.
- An AI assistant that explains, debugs, improves and tests code (Gemini or OpenAI).
- Room chat, private and public rooms, and owner, editor and viewer roles.
- Autosave, named versions, side-by-side comparison and restore.

## Start it

You need [Docker Desktop](https://www.docker.com/products/docker-desktop/), or Docker Engine with Compose.

1. Create the settings file. On Windows: `powershell -ExecutionPolicy Bypass -File setup.ps1`. On macOS or Linux: `./setup.sh`.
2. Optional: put your key in `.env` as `AI_API_KEY`, and set `AI_PROVIDER` to `gemini` or `openai`.
3. Run `docker compose up --build`. The first build downloads the compilers and takes a while.
4. Open http://localhost:8080 and create an account.

To see live editing, open the room's invite link in a second browser or a private window and sign up as someone else.

To let people on your Wi-Fi join, set `BIND=0.0.0.0` in `.env`, restart, and share `http://<your IP address>:8080`.

## How it works

```
browser ── web (nginx, React) ─┬─ /api  ── api (FastAPI) ─┬─ db (PostgreSQL)
                               │              │           └─ runner ── one container per run
                               └─ /sync ── sync (Node, Yjs)
```

| Folder | What it does |
| --- | --- |
| `web` | The interface: React, Monaco and Yjs |
| `api` | Accounts, rooms, permissions, chat, versions, AI. The only service that uses the database |
| `sync` | Merges edits and shares cursors. Loads and saves documents through the API |
| `runner` | Starts a sandbox container for each run. The only service with Docker access |
| `sandbox` | The image that user code runs in |

**Merging edits.** Each project is a Yjs document, a CRDT: every keystroke is an operation that can be applied in any order and still give everyone the same text. No server decides who wins, which is why offline edits merge too.

**Permissions.** The API signs a one-minute ticket with the person's role. The sync service checks it when a connection opens and refuses edits from viewers. Role changes apply to open connections at once.

**Running code.** Each run gets a new container with no network, a read-only disk, no privileges, one CPU, 256 MB of memory, 64 processes and 10 seconds. It is deleted afterwards.

## Put it online

1. Get a Linux server with Docker, copy the project there and run steps 1 to 3 above, with `docker compose up --build -d`.
2. Put an HTTPS proxy in front. With [Caddy](https://caddyserver.com) this is the whole configuration:

   ```
   codenest.example.com {
     reverse_proxy localhost:8080
   }
   ```

3. Set `COOKIE_SECURE=true` in `.env` and restart.
4. Back up the database: `docker compose exec db pg_dump -U codenest codenest > backup.sql`

Before you open it to strangers:

- Containers share the host's kernel, so a kernel flaw could let code escape. Install [gVisor](https://gvisor.dev) and set `SANDBOX_RUNTIME=runsc`, or run `runner` on a separate machine.
- Email addresses are not verified and there is no password reset. Both need an email service.
- Run one copy of `api` and `sync`. Rate limits and open documents live in memory; more copies need Redis.
- The AI assistant sends the open file to the provider you chose, and everyone in a room uses your key. The limit is 15 requests a minute per person.

## Develop

Needs Python 3.13, Node 22, PostgreSQL and Docker. Set the same `INTERNAL_SECRET` (32 characters or more) in each terminal.

```
docker build -t codenest-sandbox sandbox
cd api    && pip install -r requirements-dev.txt && alembic upgrade head && uvicorn app.main:app --reload
cd runner && pip install -r requirements.txt && uvicorn main:app --port 8100
cd sync   && npm install && npm run dev
cd web    && npm install && npm run dev        # http://localhost:5173
```

After changing `api/app/models.py`: `alembic revision --autogenerate -m "what changed"`.

Tests:

```
cd api    && pytest       # needs an empty database; set TEST_DATABASE_URL
cd sync   && npm test
cd runner && pytest       # starts real sandbox containers
pytest e2e                # two real browsers against a running Codenest; see the file's header
```
