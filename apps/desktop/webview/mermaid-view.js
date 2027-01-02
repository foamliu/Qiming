/**
 * Mermaid diagrams for the webview. The renderer is a static vendor file (vendor/mermaid.min.js)
 * loaded only when a diagram first appears, so pages without diagrams pay nothing for it.
 */

import { t } from "./i18n.js";

const VENDOR_URL = "/vendor/mermaid.min.js";
const cache = new Map();
let loading = null;
let configuredKey = "";
let renderCounter = 0;
// Mermaid keeps global state and removes temp elements by id, so renders run one at a time.
let renderQueue = Promise.resolve();

function withRenderLock(task) {
  const run = renderQueue.then(task, task);
  renderQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function isMermaidLanguage(language) {
  return String(language ?? "")
    .trim()
    .toLowerCase() === "mermaid";
}

/** Theme variables read from our CSS tokens, so diagrams follow light/dark and the accent. */
export function mermaidThemeVariables(styles, dark) {
  const read = (name, fallback) => (styles.getPropertyValue(name) || fallback).trim();
  const accent = read("--accent", dark ? "#89dceb" : "#0e7490");
  const text = read("--text", dark ? "#cdd6f4" : "#1b1d21");
  const bg = read("--bg", dark ? "#1e1e2e" : "#ffffff");
  const panel = read("--panel", dark ? "#181825" : "#f5f6f8");
  const border = read("--border-strong", dark ? "#45475a" : "#d2d6dc");
  return {
    darkMode: dark,
    background: bg,
    mainBkg: panel,
    primaryColor: panel,
    primaryBorderColor: accent,
    primaryTextColor: text,
    secondaryColor: panel,
    secondaryBorderColor: border,
    secondaryTextColor: text,
    tertiaryColor: panel,
    tertiaryBorderColor: border,
    tertiaryTextColor: text,
    lineColor: border,
    textColor: text,
    nodeBorder: accent,
    clusterBkg: panel,
    clusterBorder: border,
    edgeLabelBackground: bg,
    titleColor: text,
    fontFamily: "Inter Variable, Inter, system-ui, sans-serif",
  };
}

function loadLibrary() {
  if (window.mermaid) return Promise.resolve(window.mermaid);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = VENDOR_URL;
    script.async = true;
    script.onload = () => {
      if (window.mermaid) resolve(window.mermaid);
      else reject(new Error("the mermaid script did not define mermaid"));
    };
    script.onerror = () => reject(new Error("could not load the mermaid library"));
    document.head.append(script);
  }).catch((error) => {
    loading = null;
    throw error;
  });
  return loading;
}

function themeKey() {
  const dark = document.documentElement.dataset.theme === "dark";
  const accent = document.documentElement.dataset.accent ?? "cyan";
  return `${dark ? "dark" : "light"}:${accent}`;
}

function configure(lib, key) {
  if (configuredKey === key) return;
  const dark = key.startsWith("dark");
  lib.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    suppressErrorRendering: true,
    theme: "base",
    themeVariables: mermaidThemeVariables(getComputedStyle(document.documentElement), dark),
    fontFamily: "Inter Variable, Inter, system-ui, sans-serif",
    flowchart: { htmlLabels: false, curve: "basis" },
  });
  configuredKey = key;
}

/** A successful (or cached) render restores the header controls and hides any old error. */
function settleBlock(block) {
  block.classList.remove("mermaid-pending", "mermaid-error", "show-source");
  for (const stale of block.querySelectorAll(".mermaid-error-text")) stale.remove();
  const toggle = block.querySelector(".mermaid-toggle");
  if (toggle) {
    toggle.hidden = false;
    toggle.textContent = t("Source");
    toggle.title = t("Show source");
  }
}

async function renderBlock(block) {
  const sourceNode = block.querySelector(".mermaid-source");
  const canvas = block.querySelector(".mermaid-canvas");
  if (!sourceNode || !canvas) return;
  const source = sourceNode.textContent ?? "";
  if (!source.trim()) return;
  const key = `${themeKey()}\u0000${source}`;
  // Streaming re-renders markdown every tick; a diagram already showing this key is left alone
  // so its SVG is not rebuilt (which would break selection and scroll).
  if (canvas.dataset.renderedKey === key && canvas.querySelector("svg")) return;
  if (canvas.dataset.renderedKey && canvas.dataset.renderedKey !== key) {
    canvas.replaceChildren();
    delete canvas.dataset.renderedKey;
  }
  renderCounter += 1;
  // Take both token and id before any await: reading the shared counter later can hand two
  // concurrent renders the same id, and mermaid deletes the other's temp element by that id.
  const token = String(renderCounter);
  const renderId = `qiming-mermaid-${renderCounter}`;
  block.dataset.renderToken = token;
  const cached = cache.get(key);
  if (cached) {
    canvas.innerHTML = cached;
    canvas.dataset.renderedKey = key;
    settleBlock(block);
    return;
  }
  block.classList.remove("mermaid-error");
  block.classList.add("mermaid-pending");
  let id = "";
  try {
    const lib = await loadLibrary();
    id = renderId;
    const result = await withRenderLock(async () => {
      configure(lib, themeKey());
      return lib.render(renderId, source);
    });
    if (block.dataset.renderToken !== token) return;
    const svg = typeof result === "string" ? result : result.svg;
    cache.set(key, svg);
    canvas.innerHTML = svg;
    canvas.dataset.renderedKey = key;
    settleBlock(block);
  } catch (error) {
    if (block.dataset.renderToken !== token) return;
    delete canvas.dataset.renderedKey;
    block.classList.remove("mermaid-pending");
    block.classList.add("mermaid-error", "show-source");
    canvas.replaceChildren();
    for (const stale of block.querySelectorAll(".mermaid-error-text")) stale.remove();
    const message = document.createElement("div");
    message.className = "mermaid-error-text";
    const reason = error instanceof Error ? error.message : String(error);
    message.textContent = t("Mermaid could not render this diagram: {reason}").replace(
      "{reason}",
      reason.split("\n")[0] ?? "",
    );
    const sourcePre = block.querySelector(".mermaid-source");
    if (sourcePre && sourcePre.parentElement) sourcePre.parentElement.insertBefore(message, sourcePre);
    else canvas.append(message);
    // The diagram failed, so hand over the source straight away (and drop the toggle).
    const toggle = block.querySelector(".mermaid-toggle");
    if (toggle) toggle.hidden = true;
  } finally {
    // Mermaid leaves a scratch element behind when parsing fails; do not let it pile up.
    // Only clear the temp node when this render still owns the id space (mermaid cleans up on
    // success itself, and other renders now use different ids).
    if (id) document.getElementById(`d${id}`)?.remove();
  }
}

/** Render every not-yet-rendered diagram inside *root*; call after markdown lands in the DOM. */
export function hydrateMermaid(root) {
  if (!root) return;
  for (const block of root.querySelectorAll(".mermaid-block")) void renderBlock(block);
}

/** Re-render existing diagrams after a theme or accent change (cached SVGs are theme-specific). */
export function refreshMermaid(root) {
  cache.clear();
  configuredKey = "";
  hydrateMermaid(root);
}
