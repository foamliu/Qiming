#!/usr/bin/env bun
import { runCli } from "./cli.ts";

runCli(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    process.stderr.write(`qiming-mcp: ${(error as Error).stack ?? String(error)}\n`);
    process.exitCode = 2;
  },
);
