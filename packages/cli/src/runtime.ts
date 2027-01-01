/** Runtimes the OpenTUI renderer has a native FFI backend for. */
const MIN_BUN = "1.3.14";
const MIN_NODE = "26.4.0";

export interface RuntimeVersions {
  bun?: string;
  node?: string;
}

/**
 * The terminal interface loads OpenTUI's native library through `bun:ffi` or `node:ffi`. Node before
 * 26.4 has no `node:ffi`, and the renderer reports that only as an opaque FFI error, so check first
 * and say what to do. Returns the message when this runtime cannot draw the interface, else null.
 */
export function runtimeProblem(versions: RuntimeVersions = process.versions): string | null {
  if (versions.bun) {
    if (atLeast(versions.bun, MIN_BUN)) return null;
    return [
      `qiming's terminal interface needs Bun ${MIN_BUN} or newer (this is Bun ${versions.bun}).`,
      'Upgrade Bun, or use `qiming -p "task"` for a one-shot run.',
    ].join("\n");
  }
  const node = versions.node ?? "unknown";
  if (atLeast(node, MIN_NODE)) return null;
  return [
    `qiming's terminal interface needs Node.js ${MIN_NODE} or newer (this is Node.js ${node}):`,
    "the renderer loads its native library through `node:ffi`, which older Node does not have.",
    "  • run the same package on Bun:  bunx qiming",
    "  • or upgrade Node.js, then:     npm install -g qiming",
    '`qiming -p "task"` and `qiming --help` work on any Node.js.',
  ].join("\n");
}

function atLeast(version: string, minimum: string): boolean {
  const have = version.split(".").map((part) => Number.parseInt(part, 10));
  const need = minimum.split(".").map((part) => Number.parseInt(part, 10));
  for (let index = 0; index < need.length; index += 1) {
    const value = have[index];
    if (value === undefined || !Number.isFinite(value)) return false;
    if (value !== need[index]) return value > need[index]!;
  }
  return true;
}
