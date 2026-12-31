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

If the name is ever reclaimed, change `[project].name` in `packaging/pyproject.toml` and this page; nothing
else depends on it.

## Build the artifacts

Node.js 18+ (or Bun) is required at run time — the wheel ships the CLI bundled to one JavaScript file
(`qiming_agent/dist/qiming.js`), not Node itself. The launcher in `packaging/qiming_agent/__init__.py` finds
`node` or `bun`, preferring `QIMING_JS_RUNTIME` when set, and forwards the exit code.

```bash
bun run build:pypi       # bundles the CLI, then builds wheel + sdist into dist/pypi-dist/
```

The script stages a copy under `dist/pypi/`, writes the version from
`packages/cli/src/version.ts` into `pyproject.toml`, and runs `python -m build --no-isolation`
(`setuptools` and `wheel` must be installed locally). The artifacts are
`qiming_agent-<version>-py3-none-any.whl` and `qiming_agent-<version>.tar.gz`.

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

The artifacts are also attached to the GitHub release
(`https://github.com/foamliu/Qiming/releases/download/v0.1.0/qiming_agent-0.1.0-py3-none-any.whl`), so they
can be installed before the PyPI upload happens:

```bash
pip install https://github.com/foamliu/Qiming/releases/download/v0.1.0/qiming_agent-0.1.0-py3-none-any.whl
```

**Status:** the v0.1.0 wheel and sdist were built and attached to the GitHub release. The PyPI upload was
not done here because no PyPI API token exists on the build machine; the upload is one command once a token
is available.

## Release checklist

1. `bun run release 0.1.1` — bumps every version, typechecks, runs the tests, commits, tags and builds the
   wheel and sdist into `dist/pypi-dist/`. (Pass `--dry-run` to preview the bump.)
2. `git push origin main --tags`.
3. Attach the artifacts to the GitHub release, then `TWINE_PASSWORD=pypi-... bun run upload:pypi`.
4. Check `pip install qiming-agent` in a clean venv: `qiming --version` must print the new version.
