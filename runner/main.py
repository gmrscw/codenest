"""Runs untrusted code in throwaway Docker containers.

This is the only service that can reach the Docker socket. It accepts requests
from the API alone, which it recognises by the shared INTERNAL_SECRET.
"""

import asyncio
import io
import os
import secrets
import tarfile
import time
import uuid
from pathlib import PurePosixPath
from typing import Literal

from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

INTERNAL_SECRET = os.environ["INTERNAL_SECRET"]
IMAGE = os.getenv("SANDBOX_IMAGE", "codenest-sandbox")
RUN_TIMEOUT = int(os.getenv("RUN_TIMEOUT", "10"))
MEMORY = os.getenv("RUN_MEMORY", "256m")
CPUS = os.getenv("RUN_CPUS", "1")
OUTPUT_LIMIT = int(os.getenv("RUN_OUTPUT_LIMIT", "65536"))
MAX_CONCURRENT = int(os.getenv("MAX_CONCURRENT_RUNS", "4"))
# Set to "runsc" on hosts with gVisor installed for a stronger boundary.
RUNTIME = os.getenv("SANDBOX_RUNTIME", "")

COMPILE_TIMEOUT = 20
STARTUP_GRACE = 10

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
slots = asyncio.Semaphore(MAX_CONCURRENT)


class Job(BaseModel):
    language: Literal["python", "javascript", "typescript", "c", "cpp"]
    entry: str
    files: dict[str, str] = Field(max_length=500)
    stdin: str = ""


def check_path(path: str) -> str:
    parts = PurePosixPath(path).parts
    if not parts or path.startswith("/") or ".." in parts or "\0" in path:
        raise HTTPException(422, f"Invalid file path: {path!r}")
    return path


def pack(job: Job) -> bytes:
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w") as archive:
        entries = {f"src/{check_path(p)}": text for p, text in job.files.items()}
        entries["stdin"] = job.stdin
        for name, text in entries.items():
            data = text.encode("utf-8", "replace")
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = 0o644
            archive.addfile(info, io.BytesIO(data))
    return buffer.getvalue()


def docker_command(name: str, job: Job) -> list[str]:
    command = [
        "docker", "run", "--rm", "-i", "--init", "--name", name,
        "--network", "none",
        "--memory", MEMORY, "--memory-swap", MEMORY,
        "--cpus", CPUS,
        "--pids-limit", "64",
        "--read-only",
        "--tmpfs", "/work:rw,exec,nosuid,nodev,size=64m,mode=1777",
        "--tmpfs", "/tmp:rw,exec,nosuid,nodev,size=32m,mode=1777",
        "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges",
        "--user", "10001:10001",
        "--ulimit", "nofile=256:256",
        "--ulimit", "core=0:0",
        "--log-driver", "none",
        "--pull", "never",
        "--env", "HOME=/tmp",
        "--env", "PYTHONDONTWRITEBYTECODE=1",
    ]  # fmt: skip
    if RUNTIME:
        command += ["--runtime", RUNTIME]
    return command + [
        IMAGE, "codenest-run", job.language, job.entry, str(RUN_TIMEOUT),
    ]  # fmt: skip


async def kill(name: str) -> None:
    process = await asyncio.create_subprocess_exec(
        "docker", "kill", name,
        stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
    )  # fmt: skip
    await process.wait()


async def execute(job: Job) -> dict:
    archive = pack(job)
    name = f"codenest-run-{uuid.uuid4().hex}"
    started = time.monotonic()
    process = await asyncio.create_subprocess_exec(
        *docker_command(name, job),
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )

    chunks: list[tuple[str, bytes]] = []
    size = 0
    too_much = asyncio.Event()

    async def feed() -> None:
        try:
            process.stdin.write(archive)
            await process.stdin.drain()
            process.stdin.close()
        except (BrokenPipeError, ConnectionResetError):
            pass

    async def read(stream: asyncio.StreamReader, label: str) -> None:
        nonlocal size
        while data := await stream.read(4096):
            if size >= OUTPUT_LIMIT:
                too_much.set()
                continue
            data = data[: OUTPUT_LIMIT - size]
            size += len(data)
            chunks.append((label, data))

    work = asyncio.gather(
        feed(), read(process.stdout, "stdout"), read(process.stderr, "stderr"), process.wait()
    )
    flood = asyncio.create_task(too_much.wait())
    timed_out = False
    try:
        deadline = COMPILE_TIMEOUT + RUN_TIMEOUT + STARTUP_GRACE
        await asyncio.wait({work, flood}, timeout=deadline, return_when=asyncio.FIRST_COMPLETED)
        if not work.done():
            timed_out = not too_much.is_set()
            await kill(name)
        await work
    except asyncio.CancelledError:
        await kill(name)
        raise
    finally:
        flood.cancel()

    # Join neighbouring chunks first so a multi-byte character is never split.
    output: list[dict] = []
    for label, data in chunks:
        if output and output[-1]["stream"] == label:
            output[-1]["data"] += data
        else:
            output.append({"stream": label, "data": data})
    code = process.returncode
    if code == 125:  # Docker itself failed: a missing image, for example.
        message = b"".join(item["data"] for item in output).decode("utf-8", "replace")
        print("docker run failed:", message, flush=True)
        raise HTTPException(503, "The code sandbox is not available")
    elapsed = time.monotonic() - started
    # `timeout` reports 124, or 137 when the program ignored the first signal.
    timed_out = timed_out or code == 124 or (code == 137 and elapsed > RUN_TIMEOUT)
    return {
        "output": [
            {"stream": item["stream"], "text": item["data"].decode("utf-8", "replace")}
            for item in output
        ],
        "exit_code": code,
        "timed_out": timed_out,
        "out_of_memory": code == 137 and not timed_out and not too_much.is_set(),
        "truncated": too_much.is_set(),
        "duration_ms": round(elapsed * 1000),
    }


@app.get("/health")
async def health() -> dict:
    return {"ok": True}


@app.post("/run")
async def run(job: Job, authorization: str = Header("")) -> dict:
    if not secrets.compare_digest(authorization.encode(), f"Bearer {INTERNAL_SECRET}".encode()):
        raise HTTPException(401, "Not authorised")
    if check_path(job.entry) not in job.files:
        raise HTTPException(422, "The entry file is not part of the project")
    async with slots:
        return await execute(job)
