# Publishing to npm

The npm package is **`qiming`**, the same name the README tells people to install:

```bash
npm install -g qiming
qiming
```

npm is the natural channel for this project: the CLI is a Node program, and `npm install -g qiming`
is the shortest path from a Node toolchain to the `qiming` command. The name `qiming` is free
(`npm view qiming` is a 404).

## What gets published

`qiming` is a launcher; the code lives in one package per platform, the shape opencode and cline ship.

| package | contents |
|---|---|
| `qiming` | `bin/qiming.js`, `bin/qiming-mcp.js`, `bin/launch.js`, `README.md`, `LICENSE` |
| `qiming-<os>-<arch>` | `bin/qiming[.exe]`, `bin/qiming-mcp[.exe]` — `bun build --compile` output |

`qiming`'s manifest is written by `scripts/build-npm.ts`:

- `bin: { qiming: "bin/qiming.js", "qiming-mcp": "bin/qiming-mcp.js" }` — Node runs these two files only
- `optionalDependencies: { "qiming-win32-x64": "<version>", ... }` — npm installs the one whose `os`/`cpu`
  match the host; each platform package declares both fields
- `engines: { node: ">=18" }` — the launcher is plain Node, the binary brings its own runtime
- no `dependencies`: nothing is resolved at run time

The binary embeds Bun, OpenTUI's native library (`opentui.dll` / `libopentui.so`) and the tree-sitter
assets, so `npm install -g qiming` starts on any Node. A package that shipped only JavaScript
(`dist/index.js` + `@opentui/core`) needs `node:ffi` — Node 26.4+ — to load the renderer, and that is
exactly the 0.3.0 failure: npm reported success, then the TUI exited with an FFI error on Node 22.

`packages/cli/package.json` stays the dev manifest (`bin` points at the sources for `bun link` and
`bun run qiming`); the published manifests are produced by the build script, not copied.

## Build the packages

```bash
bun run build:npm            # this platform + the launcher -> dist/npm, dist/npm-platforms/
bun run build:npm -- --all   # every platform (each needs its own @opentui/core-<os>-<arch> installed)
```

`--all` compiles ten binaries (two per platform). Cross-building only needs the other platforms'
`@opentui/core-*` packages present, since the renderer's native library is resolved at compile time.
`win32-arm64` is left out: npm's spam filter rejects the name `qiming-win32-arm64` with a 403.

Verify the tarballs before uploading:

```bash
cd dist/npm-platforms/qiming-win32-x64 && npm pack --dry-run   # LICENSE, package.json, bin/qiming.exe, bin/qiming-mcp.exe
cd dist/npm && npm pack --dry-run                              # LICENSE, README.md, package.json, bin/launch.js, bin/qiming.js, bin/qiming-mcp.js
```

Install the two tarballs into a scratch directory and run them under an old Node — that is the check
that the artifact works:

```bash
npm install <path>/qiming-0.4.0.tgz <path>/qiming-win32-x64-0.4.0.tgz
node node_modules/qiming/bin/qiming.js --version
```

## Upload

```bash
npm login
bun run upload:npm                    # platform packages first, then qiming
bun run upload:npm -- --dry-run       # show the tarballs without publishing
bun run upload:npm -- --tag next      # publish under a dist-tag
```

`upload:npm` publishes `dist/npm-platforms/*` before `dist/npm`, so `qiming`'s optionalDependencies
already resolve when the launcher package lands. It checks `npm whoami` first and stops with a hint if
you are not logged in. Credentials come from `npm login` (`~/.npmrc`), not from an environment
variable.

## Release checklist

1. `bun run release 0.2.1` — bumps every version, typechecks, runs the tests, commits, tags and builds
   the npm staging tree.
2. `git push origin main --tags`.
3. `bun run upload:npm`.
4. Check in a clean directory: `npm install -g qiming && qiming --version` must print the new version.
