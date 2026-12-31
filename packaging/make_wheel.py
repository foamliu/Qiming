"""Build one platform-tagged wheel from the staged qiming_agent tree.

A wheel is a zip of the package plus a `.dist-info` directory, so this needs no build backend:
the payload is a prebuilt JavaScript bundle, OpenTUI's native library for one platform, and
the tree-sitter assets the Markdown code blocks use.

    python packaging/make_wheel.py --stage dist/pypi/win32-x64 --out dist/pypi-dist \
        --version 0.1.0 --plat win_amd64 --readme README.md --license LICENSE
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import zipfile
from pathlib import Path

METADATA = """Metadata-Version: 2.1
Name: qiming-agent
Version: {version}
Summary: Qiming - a minimal agent harness that leaves the decisions to the model
License: MIT
Author: Qiming contributors
Keywords: agent,harness,llm,coding-agent,cli
Classifier: Environment :: Console
Classifier: Intended Audience :: Developers
Classifier: License :: OSI Approved :: MIT License
Classifier: Programming Language :: Python :: 3
Classifier: Topic :: Software Development :: Build Tools
Classifier: Topic :: Utilities
Requires-Python: >=3.9
Project-URL: Homepage, https://github.com/foamliu/Qiming
Project-URL: Source, https://github.com/foamliu/Qiming

{readme}
"""

WHEEL = """Wheel-Version: 1.0
Generator: qiming-build
Root-Is-Purelib: false
Tag: py3-none-{plat}
"""

ENTRY_POINTS = """[console_scripts]
qiming = qiming_agent:main
"""


def digest(data: bytes) -> str:
    hashed = hashlib.sha256(data).digest()
    return "sha256=" + base64.urlsafe_b64encode(hashed).rstrip(b"=").decode("ascii")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--stage", required=True, help="directory holding qiming_agent/")
    parser.add_argument("--out", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--plat", required=True, help="wheel platform tag, e.g. win_amd64")
    parser.add_argument("--readme", required=True)
    parser.add_argument("--license", required=True)
    args = parser.parse_args()

    stage = Path(args.stage)
    package = stage / "qiming_agent"
    if not package.is_dir():
        raise SystemExit(f"no package at {package}")

    dist_info = f"qiming_agent-{args.version}.dist-info"
    readme = Path(args.readme).read_text(encoding="utf-8")
    payload: list[tuple[str, bytes]] = []
    for path in sorted(package.rglob("*")):
        if path.is_file():
            payload.append((path.relative_to(stage).as_posix(), path.read_bytes()))
    payload.append((f"{dist_info}/METADATA", METADATA.format(version=args.version, readme=readme).encode("utf-8")))
    payload.append((f"{dist_info}/WHEEL", WHEEL.format(plat=args.plat).encode("utf-8")))
    payload.append((f"{dist_info}/entry_points.txt", ENTRY_POINTS.encode("utf-8")))
    payload.append((f"{dist_info}/LICENSE", Path(args.license).read_bytes()))

    records = [f"{name},{digest(data)},{len(data)}" for name, data in payload]
    records.append(f"{dist_info}/RECORD,,")
    record_name = f"{dist_info}/RECORD"

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    target = out_dir / f"qiming_agent-{args.version}-py3-none-{args.plat}.whl"
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, data in payload:
            # The zip entry carries the mode, so the bundled executable has to say it is one. pip only
            # keeps the exec bit when the entry is marked S_IFREG (0o100000) as well as 0o755.
            info = zipfile.ZipInfo(name)
            info.external_attr = (0o100755 if name.startswith("qiming_agent/bin/") else 0o100644) << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(info, data)
        archive.writestr(record_name, "\n".join(records) + "\n")

    print(f"{target} ({target.stat().st_size / 1024 / 1024:.1f} MiB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
