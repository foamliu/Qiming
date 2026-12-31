@echo off
rem Run Qiming from a checkout without `bun run`. Add this directory to PATH.
bun "%~dp0packages\cli\src\index.ts" %*
