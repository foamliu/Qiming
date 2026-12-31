"""Qiming's Python entry point.

The harness itself is a TypeScript program. `pip install qiming-agent` ships the CLI already
bundled to one JavaScript file (qiming_agent/dist/qiming.js); this module only finds a
JavaScript runtime and hands it the user's arguments, so nothing is installed globally.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

DIST = Path(__file__).resolve().parent / "dist" / "qiming.js"

_RUNTIME_HINT = (
    "qiming needs Node.js 18+ or Bun to run.\n"
    "Install one of them, then run `qiming` again:\n"
    "  Node.js: https://nodejs.org  (or: apt install nodejs, brew install node)\n"
    "  Bun:     https://bun.sh     (curl -fsSL https://bun.sh/install | bash)"
)


def _runtimes() -> list[str]:
    candidates: list[str] = []
    for name in ("node", "bun"):
        found = shutil.which(name)
        if found:
            candidates.append(found)
    # QIMING_JS_RUNTIME lets a user pin one, e.g. a Bun binary that is not on PATH.
    pinned = os.environ.get("QIMING_JS_RUNTIME", "").strip()
    if pinned and Path(pinned).exists():
        candidates.insert(0, pinned)
    return candidates


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if not DIST.exists():
        print(f"qiming: the bundled CLI is missing at {DIST}", file=sys.stderr)
        return 1

    runtimes = _runtimes()
    if not runtimes:
        print(_RUNTIME_HINT, file=sys.stderr)
        return 1

    runtime = runtimes[0]
    command = [runtime, str(DIST), *args]
    try:
        # Pass the child's exit code through so `qiming -p ... && ...` works like the CLI.
        return subprocess.call(command)
    except KeyboardInterrupt:
        return 130
    except (BrokenPipeError, OSError) as error:
        print(f"qiming: could not start {runtime}: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
