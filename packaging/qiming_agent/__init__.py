"""Qiming's Python entry point.

`pip install qiming-agent` ships one self-contained executable per platform (`bin/qiming`), so this
module only hands the user's arguments to it and forwards the exit code. Nothing else has to be
installed: Bun's runtime, OpenTUI's native library and the tree-sitter grammars live inside that file.
The MCP bridge (`bin/qiming-mcp`) rides along so a wheel install can call MCP servers from bash.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

PACKAGE = Path(__file__).resolve().parent
SUFFIX = ".exe" if sys.platform == "win32" else ""
EXECUTABLE = PACKAGE / "bin" / f"qiming{SUFFIX}"
MCP_EXECUTABLE = PACKAGE / "bin" / f"qiming-mcp{SUFFIX}"


def _run(name: str, executable: Path, argv: list[str] | None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if not executable.exists():
        print(f"{name}: the bundled executable is missing at {executable}", file=sys.stderr)
        return 1

    command = [str(executable), *args]
    try:
        if os.name == "nt":
            # Windows has no exec: start it and pass the exit code through.
            return subprocess.call(command)
        # Elsewhere the process is replaced, so signals and the TTY reach qiming untouched.
        os.execv(command[0], command)
    except KeyboardInterrupt:
        return 130
    except OSError as error:
        print(f"{name}: could not start {executable}: {error}", file=sys.stderr)
        return 1


def main(argv: list[str] | None = None) -> int:
    return _run("qiming", EXECUTABLE, argv)


def main_mcp(argv: list[str] | None = None) -> int:
    return _run("qiming-mcp", MCP_EXECUTABLE, argv)


if __name__ == "__main__":
    raise SystemExit(main())
