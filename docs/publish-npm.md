# Publishing to npm

The npm package is **`qiming`**, the same name the README tells people to install:

```bash
npm install -g qiming
qiming
```

npm is the natural channel for this project: the CLI is a Node program, and `npm install -g qiming`
is the shortest path from a Node toolchain to the `qiming` command. The name `qiming` is free
(`npm view qiming` is a 404).

## What the package contains

| path | what it is |
|---|---|
| `dist/index.js` | the CLI, bundled from `packages/cli` for Node |
| `dist/mcp.js` | `qiming-mcp`, bundled from `packages/mcp` |
| `package.json` | `bin: { qiming, qiming-mcp }`, `dependencies: @opentui/core, web-tree-sitter` |
| `README.md`, `LICENSE` | copied from the repo root |

Both bundles are built with `--external @opentui/core --external web-tree-sitter`, so the tarball stays
small and those two stay normal dependencies. That is deliberate: at TUI start-up the renderer resolves
its platform package (`@opentui/core-<platform>-<arch>`, an `optionalDependency` of `@opentui/core`)
for the native library, and the Markdown renderable loads the tree-sitter grammars. A bundle that
inlined them would ship no native library and fail in a clean install; leaving them dependencies lets
npm pick the right prebuilt package for the host. The sources' `#!/usr/bin/env bun` shebang is
rewritten to `node` in the staged files, so the package runs on Node without Bun.

`packages/cli/package.json` is the source of truth for the manifest:

- `name: "qiming"`, `bin: { qiming: "dist/index.js", qiming-mcp: "dist/mcp.js" }`
- `dependencies: { "@opentui/core": "^0.9.19", "web-tree-sitter": "0.25.10" }`
- `devDependencies: { "@qiming/core": "workspace:*" }` — dev only; its source is bundled into
  `dist/index.js`, and the staged manifest drops `devDependencies`
- no `private` flag, so the workspace package can be published

## Build the package

```bash
bun run build:npm        # bundles the CLI and the MCP bridge, stages dist/npm/
```

The script stages a copy under `dist/npm/`: the two bundles, a `package.json` whose `version` is read
from `packages/cli/src/version.ts`, and `README.md` / `LICENSE`. The staged manifest drops the
`scripts` block (so an install never tries to rebuild from missing sources) and `devDependencies`
(which npm cannot resolve from a workspace link).

Verify the tarball before uploading:

```bash
cd dist/npm && npm pack --dry-run     # 5 files: LICENSE, README.md, package.json, dist/index.js, dist/mcp.js
```

## Upload

```bash
npm login
bun run upload:npm                    # publishes dist/npm/
bun run upload:npm -- --dry-run       # show the tarball without publishing
bun run upload:npm -- --tag next      # publish under a dist-tag
```

`upload:npm` checks `npm whoami` first and stops with a hint if you are not logged in. Credentials
come from `npm login` (`~/.npmrc`), not from an environment variable.

## Release checklist

1. `bun run release 0.2.1` — bumps every version, typechecks, runs the tests, commits, tags and builds
   the npm staging tree.
2. `git push origin main --tags`.
3. `bun run upload:npm`.
4. Check in a clean directory: `npm install -g qiming && qiming --version` must print the new version.
