"""Qiming's Python entry point.

`pip install qiming-agent` ships one self-contained executable per platform (`bin/qiming`), so this
module only hands the user's arguments to it and forwards the exit code. Nothing else has to be
installed: Bun's runtime, OpenTUI's native library and the tree-sitter grammars live inside that file.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

PACKAGE = Path(__file__).resolve().parent
EXECUTABLE = PACKAGE / "bin" / ("qiming.exe" if sys.platform == "win32" else "qiming")


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if not EXECUTABLE.exists():
        print(f"qiming: the bundled executable is missing at {EXECUTABLE}", file=sys.stderr)
        return 1

    command = [str(EXECUTABLE), *args]
    try:
        if os.name == "nt":
            # Windows has no exec: start it and pass the exit code through.
            return subprocess.call(command)
        # Elsewhere the process is replaced, so signals and the TTY reach qiming untouched.
        os.execv(command[0], command)
    except KeyboardInterrupt:
        return 130
    except OSError as error:
        print(f"qiming: could not start {EXECUTABLE}: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
