# Publishing to PyPI

The PyPI project is **`qiming-agent`**:

```bash
pip install qiming-agent
qiming
```

The console script it installs is `qiming`, so the command is unchanged. The distribution name could not
be `qiming`:

> **`qiming` is already taken on PyPI** — version 1.0, an empty package with no summary, no homepage and no
> source (`https://pypi.org/project/qiming/`). PyPI has no name-ownership transfer for a package like that
> outside the [PEP 541 name-retention process](https://peps.python.org/pep-0541/), which needs a public
> project that already exists and meets the notability bar. Until that goes through, `pip install qiming`
> installs someone else's package, **not Qiming**.

If the name is ever reclaimed, change `Name:` in `packaging/make_wheel.py` and this page; nothing else
depends on it.

## Build the artifacts

The wheel carries a **compiled executable**, the way OpenCode ships `opencode-<os>-<arch>`:

| path inside the wheel | what it is |
|---|---|
| `qiming_agent/bin/qiming(.exe)` | the whole CLI in one file: Bun's runtime, OpenTUI's native library and the tree-sitter grammars are embedded (≈171 MiB, mode 755 in the zip) |
| `qiming_agent/__init__.py` | the launcher: `os.execv` on POSIX, `subprocess.call` on Windows, exit code forwarded |
| `qiming_agent-<version>.dist-info/` | metadata, `entry_points.txt` (`qiming = qiming_agent:main`), `RECORD` |

`pip install qiming-agent` therefore needs **no other runtime** — no Bun, no Node. Because the binary is
platform-specific, the wheel is too: one file per platform, tagged `py3-none-<platform>` (`win_amd64`,
`win_arm64`, `manylinux_2_17_x86_64`, `manylinux_2_17_aarch64`, `macosx_10_9_x86_64`,
`macosx_11_0_arm64`), about **82 MiB** each (PyPI caps a new project at 100 MB per file, so `qiming-mcp` is not in the wheel; `build:bin` and the GitHub release ship it beside `qiming`) (OpenCode's Windows binary is 203 MiB for comparison).

```bash
bun run build:pypi        # the wheel for this machine -> dist/pypi-dist/
bun run build:pypi --keep # only stage the tree under dist/pypi/
bun run build:pypi --musl # Linux only: musl target/tag instead of glibc
```

`bun build --compile` embeds the native library of the platform it is running on, so **each platform's
wheel is built on that platform** — use a CI matrix (one job per OS) rather than cross-compiling.
`scripts/build-pypi.ts` compiles, copies the launcher, and hands the tree to
`packaging/make_wheel.py`, which writes the zip, the `.dist-info` files and `RECORD` (only Python 3 is
needed — no `setuptools`/`wheel`).

`bun run build:bin` produces the same executable outside a wheel, at `dist/qiming[.exe]`, for people who
just want to download one file.

Verify before uploading:

```bash
python -m venv /tmp/qiming-venv
/tmp/qiming-venv/bin/pip install dist/pypi-dist/qiming_agent-*.whl
/tmp/qiming-venv/bin/qiming --version
```

## Upload

An API token scoped to the project is needed (`https://pypi.org/manage/account/token/`):

```bash
python -m pip install --user --upgrade twine
TWINE_PASSWORD=pypi-... bun run upload:pypi
```

Or, without the helper: `TWINE_USERNAME=__token__ TWINE_PASSWORD=pypi-... python -m twine upload dist/pypi-dist/*`.
Use `-- --repository testpypi` first for a practice run against `https://test.pypi.org`.

The artifacts are also attached to the GitHub release, so they can be installed before the PyPI upload
happens (pick the file matching `python -c "import sysconfig; print(sysconfig.get_platform())"`):

```bash
pip install https://github.com/foamliu/Qiming/releases/download/v0.2.0/qiming_agent-0.2.0-py3-none-win_amd64.whl
```

**Status:** 0.2.0 is on PyPI for `win_amd64` (82.3 MiB) and `manylinux_2_17_x86_64` (83.8 MiB); both
were installed into a clean venv, where `qiming --version` prints `0.2.0`. The macOS and arm64 wheels
build the same way on their own machine, with the caveat that the `manylinux` tag only promises glibc
2.17+ on x86_64.

## Release checklist

1. `bun run release 0.2.1` — bumps every version, typechecks, runs the tests, commits, tags and builds the
   wheel into `dist/pypi-dist/`. (Pass `--dry-run` to preview the bump.)
2. `git push origin main --tags`.
3. Attach the artifacts to the GitHub release, then `TWINE_PASSWORD=pypi-... bun run upload:pypi`.
4. Check `pip install qiming-agent` in a clean venv: `qiming --version` must print the new version.
