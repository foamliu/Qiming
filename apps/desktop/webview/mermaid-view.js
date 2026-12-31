/**
 * Mermaid diagrams for the webview. The renderer is a static vendor file (vendor/mermaid.min.js)
 * loaded only when a diagram first appears, so pages without diagrams pay nothing for it.
 */

const VENDOR_URL = "/vendor/mermaid.min.js";
const cache = new Map();
let loading = null;
let configuredKey = "";
let renderCounter = 0;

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

async function renderBlock(block) {
  const sourceNode = block.querySelector(".mermaid-source");
  const canvas = block.querySelector(".mermaid-canvas");
  if (!sourceNode || !canvas) return;
  const source = sourceNode.textContent ?? "";
  if (!source.trim()) return;
  renderCounter += 1;
  const token = String(renderCounter);
  block.dataset.renderToken = token;
  const key = `${themeKey()}\u0000${source}`;
  const cached = cache.get(key);
  if (cached) {
    canvas.innerHTML = cached;
    block.classList.remove("mermaid-error", "mermaid-pending");
    return;
  }
  block.classList.remove("mermaid-error");
  block.classList.add("mermaid-pending");
  let id = "";
  try {
    const lib = await loadLibrary();
    configure(lib, themeKey());
    id = `qiming-mermaid-${renderCounter}`;
    const result = await lib.render(id, source);
    if (block.dataset.renderToken !== token) return;
    const svg = typeof result === "string" ? result : result.svg;
    cache.set(key, svg);
    canvas.innerHTML = svg;
    block.classList.remove("mermaid-pending", "mermaid-error");
  } catch (error) {
    if (block.dataset.renderToken !== token) return;
    block.classList.remove("mermaid-pending");
    block.classList.add("mermaid-error");
    canvas.replaceChildren();
    const message = document.createElement("div");
    message.className = "mermaid-error-text";
    const reason = error instanceof Error ? error.message : String(error);
    message.textContent = `Mermaid could not render this diagram: ${reason.split("\n")[0]}`;
    canvas.append(message);
  } finally {
    // Mermaid leaves a scratch element behind when parsing fails; do not let it pile up.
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
