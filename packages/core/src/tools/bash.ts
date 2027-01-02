import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

import { abortError } from "../util.ts";

export interface BashOptions {
  command: string;
  cwd: string;
  timeoutMs: number;
  /** Explicit shell executable from config; null picks bash, else the platform default. */
  shell: string | null;
  signal?: AbortSignal;
  onOutput?: (chunk: string) => void;
}

export interface BashResult {
  output: string;
  exitCode: number | null;
  durationMs: number;
  killed: boolean;
  timedOut: boolean;
}

interface Shell {
  label: string;
  file: string;
  args: (command: string) => string[];
  env: Record<string, string | undefined>;
}

const MAX_BUFFER_CHARS = 4_000_000;

let cachedBash: string | null | undefined;

/** Git Bash or any usable bash; the WSL launcher in System32 is not it. */
export function findBash(): string | null {
  if (cachedBash !== undefined) return cachedBash;
  const candidates: string[] = [];
  if (process.platform === "win32") {
    candidates.push(
      "C:\\Program Files\\Git\\bin\\bash.exe",
      "C:\\Program Files\\Git\\usr\\bin\\bash.exe",
      "C:\\Program Files (x86)\\Git\\bin\\bash.exe",
    );
  }
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    if (process.platform === "win32" && /[\\/](system32|windowsapps)[\\/]/i.test(dir)) continue;
    candidates.push(join(dir, process.platform === "win32" ? "bash.exe" : "bash"));
  }
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    // Verify it runs: C:\Windows\System32\bash.exe is a WSL launcher and fails without a distro.
    const probe = spawnSync(file, ["-lc", "exit 0"], { timeout: 5000, windowsHide: true, stdio: "ignore" });
    if (probe.status === 0) {
      cachedBash = file;
      return file;
    }
  }
  cachedBash = null;
  return null;
}

/** Resolve the shell once so the prompt and the status bar can name it. */
export function resolveShell(configured: string | null): Shell {
  if (configured) {
    const file = configured;
    if (/pwsh|powershell/i.test(file)) return powershell(file);
    if (/cmd\.exe$/i.test(file)) return cmdShell(file);
    return bashShell(file);
  }
  const bash = findBash();
  if (bash) return bashShell(bash);
  return process.platform === "win32" ? powershell("powershell.exe") : bashShell("/bin/sh");
}

function bashShell(file: string): Shell {
  return {
    label: `bash (${file})`,
    file,
    args: (command) => ["-lc", command],
    env: { LANG: "C.UTF-8", LC_ALL: "C.UTF-8" },
  };
}

function powershell(file: string): Shell {
  return {
    label: `powershell (${file})`,
    file,
    args: (command) => [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${command}`,
    ],
    env: { PYTHONIOENCODING: "utf-8" },
  };
}

function cmdShell(file: string): Shell {
  return { label: `cmd (${file})`, file, args: (command) => ["/d", "/s", "/c", `chcp 65001>nul & ${command}`], env: {} };
}

/**
 * Run one command and return combined stdout+stderr. The process group is killed on
 * timeout or abort; output streams to *onOutput* as it arrives.
 */
export function runBash(options: BashOptions): Promise<BashResult> {
  const shell = resolveShell(options.shell);
  const started = Date.now();
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) return reject(abortError());

    const child = spawn(shell.file, shell.args(options.command), {
      cwd: options.cwd,
      env: { ...process.env, ...shell.env, NO_COLOR: "1", TERM: "dumb" },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      detached: process.platform !== "win32",
    });

    let output = "";
    let dropped = 0;
    let timedOut = false;
    let aborted = false;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const append = (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      if (output.length < MAX_BUFFER_CHARS) {
        output += text;
      } else {
        dropped += text.length;
      }
      try {
        options.onOutput?.(text);
      } catch {
        // A display must not break the command.
      }
    };

    child.stdout?.on("data", append);
    child.stderr?.on("data", append);

    const killTree = () => {
      if (child.pid !== undefined) {
        if (process.platform === "win32") {
          // taskkill walks the tree, so it must finish before the direct kill below removes the
          // parent it walks from; the timeout keeps a wedged taskkill from blocking forever.
          try {
            spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
              timeout: 5000,
              windowsHide: true,
              stdio: "ignore",
            });
          } catch {
            // Fall through to the direct kill below.
          }
        } else {
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {
            // The group is already gone.
          }
        }
        try {
          child.kill("SIGKILL");
        } catch {
          // Already gone.
        }
      }
      // An orphaned grandchild can keep the pipes open long after the shell died (a background
      // job, a dev server), so stop reading: the killed command must settle now instead of
      // waiting for the orphan to exit.
      child.stdout?.destroy();
      child.stderr?.destroy();
    };

    const settle = (action: () => void) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      action();
    };

    const result = (exitCode: number | null): BashResult => {
      if (dropped) output += `\n…[${dropped} characters of output dropped: buffer limit]`;
      return {
        output,
        exitCode,
        durationMs: Date.now() - started,
        killed: timedOut || aborted,
        timedOut,
      };
    };

    const onAbort = () => {
      aborted = true;
      killTree();
      settle(() => reject(abortError()));
    };

    timer = setTimeout(() => {
      timedOut = true;
      killTree();
      settle(() => resolve(result(null)));
    }, options.timeoutMs);

    options.signal?.addEventListener("abort", onAbort, { once: true });

    child.on("error", (error) => {
      settle(() => {
        // ENOENT names the executable, which reads as "bash is missing" when the cwd vanished.
        if ((error as NodeJS.ErrnoException).code === "ENOENT" && !existsSync(options.cwd)) {
          reject(new Error(`working directory does not exist: ${options.cwd} (cannot start ${shell.label})`));
          return;
        }
        reject(new Error(`cannot start ${shell.label} in ${options.cwd}: ${error.message}`));
      });
    });
    child.on("close", (code) => settle(() => resolve(result(code))));
  });
}
