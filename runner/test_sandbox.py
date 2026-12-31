"""Runs real containers. Needs Docker and the codenest-sandbox image."""

import asyncio
import os

os.environ.setdefault("INTERNAL_SECRET", "test")
os.environ.setdefault("RUN_TIMEOUT", "3")

import pytest

from main import Job, execute


def run(language: str, files: dict[str, str], stdin: str = "") -> dict:
    job = Job(language=language, entry=next(iter(files)), files=files, stdin=stdin)
    result = asyncio.run(execute(job))
    for name in ("stdout", "stderr"):
        result[name] = "".join(i["text"] for i in result["output"] if i["stream"] == name)
    return result


@pytest.mark.parametrize(
    ("language", "files"),
    [
        ("python", {"main.py": "from lib.a import x\nprint(x, input())", "lib/a.py": "x = 'hi'"}),
        ("javascript", {"m.js": "console.log(require('./a').x, require('fs').readFileSync(0,'utf8'))", "a.js": "exports.x='hi'"}),
        ("typescript", {"m.ts": "import {x, E} from './a'\nimport {readFileSync} from 'fs'\nconst s: string = x; console.log(s, readFileSync(0,'utf8'), E.A ? '' : '')", "a.ts": "export const x = 'hi'; export enum E {A}"}),
        ("c", {"m.c": '#include <stdio.h>\n#include "a.h"\nint main(void){char b[9];scanf("%8s",b);printf("%s %s\\n",x(),b);}', "a.h": "const char*x(void);", "a.c": '#include "a.h"\nconst char*x(void){return "hi";}', "other.c": "int main(void){return 9;}"}),
        ("cpp", {"m.cpp": "#include <iostream>\nint main(){std::string s;std::cin>>s;std::cout<<\"hi \"<<s;}"}),
    ],
)  # fmt: skip
def test_languages(language, files):
    result = run(language, files, "there")
    assert result["stdout"].strip() == "hi there", result
    assert result["exit_code"] == 0


def test_compile_error_is_reported():
    result = run("c", {"m.c": "int main(void) { return x; }"})
    assert result["exit_code"] == 1
    assert "undeclared" in result["stderr"]


def test_endless_loop_is_stopped():
    assert run("python", {"m.py": "print('start')\nwhile True: pass"})["timed_out"]


def test_program_that_ignores_signals_is_stopped():
    code = "import signal\nsignal.signal(signal.SIGTERM, signal.SIG_IGN)\nwhile True: pass"
    result = run("python", {"m.py": code})
    assert result["timed_out"] and not result["out_of_memory"]


def test_memory_is_limited():
    result = run("python", {"m.py": "x = bytearray(2_000_000_000)\nx[::4096] = b'1' * len(x[::4096])"})
    assert result["exit_code"] != 0


def test_output_is_limited():
    result = run("python", {"m.py": "while True: print('x' * 1000)"})
    assert result["truncated"] and len(result["stdout"]) <= 65536


def test_no_network():
    code = "import socket\nsocket.create_connection(('1.1.1.1', 53), 2)"
    assert run("python", {"m.py": code})["exit_code"] == 1


def test_fork_bomb_is_contained():
    code = "import os, time\nn = 0\ntry:\n  while os.fork(): n += 1\n  time.sleep(1)\nexcept OSError: print('blocked', n)"
    assert "blocked" in run("python", {"m.py": code})["stdout"]


def test_not_root_and_read_only():
    code = "import os\nprint(os.getuid())\nopen('/etc/evil', 'w')"
    result = run("python", {"m.py": code})
    assert result["stdout"].strip() == "10001" and result["exit_code"] == 1


def test_leaves_no_containers_behind():
    async def names():
        process = await asyncio.create_subprocess_exec(
            "docker", "ps", "-aq", "--filter", "name=codenest-run-", stdout=-1
        )
        return (await process.communicate())[0]

    assert asyncio.run(names()) == b""
