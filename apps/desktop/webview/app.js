import { clampZoom, imageFileName, stepIndex, zoomBy } from "./gallery.js";
import { icon } from "./icons.js";
import { currentLanguage, setLanguage, t, tHtml, translateDocument } from "./i18n.js";
import { extractCodeBlocks, markdown } from "./markdown.js";
import { hydrateMermaid, refreshMermaid } from "./mermaid-view.js";
import { dequeue, enqueue, queueLabel, removeQueued } from "./queue.js";
import { nextSticky, shouldShowScrollButton } from "./scroll.js";
import { findOccurrences, matchLabel } from "./search.js";
import { formatThoughtLabel } from "./thinking.js";
import { classifyTool, toolMetaLabel, workSummaryLabel } from "./tools.js";
import { filterSessions, sessionTitleFromPrompt, stripContext, toolExitCode } from "./transcript.js";

const els = {
  conversation: document.getElementById("conversation"),
  scroll: document.getElementById("scroll"),
  empty: document.getElementById("empty"),
  input: document.getElementById("input"),
  send: document.getElementById("send-button"),
  stop: document.getElementById("stop-button"),
  whereTitle: document.getElementById("where-title"),
  version: document.getElementById("version"),
  newButton: document.getElementById("new-button"),
  scrollBottom: document.getElementById("scroll-bottom"),
  statusModel: document.getElementById("status-model"),
  statusHint: document.getElementById("status-hint"),
  effortSelect: document.getElementById("effort-select"),
  effortButton: document.getElementById("effort-button"),
  effortMenu: document.getElementById("effort-menu"),
  effortLabel: document.getElementById("effort-label"),
  offline: document.getElementById("offline"),
  retry: document.getElementById("retry"),
  contextWindowInput: document.getElementById("context-window-input"),
  fontSizeSlider: document.getElementById("font-size-slider"),
  fontSizeDown: document.getElementById("font-size-down"),
  fontSizeUp: document.getElementById("font-size-up"),
  fontSizeValue: document.getElementById("font-size-value"),
  modelMetaButton: document.getElementById("status-model-button"),
  modelDialog: document.getElementById("model-dialog"),
  modelForm: document.getElementById("model-form"),
  modelInput: document.getElementById("model-input"),
  modelCancel: document.getElementById("model-cancel"),
  workspaceButton: document.getElementById("workspace-button"),
  workspaceLabel: document.getElementById("workspace-label"),
  workspaceMenu: document.getElementById("workspace-menu"),
  workspaceDialog: document.getElementById("workspace-dialog"),
  workspaceForm: document.getElementById("workspace-form"),
  workspaceInput: document.getElementById("workspace-input"),
  workspaceBrowse: document.getElementById("workspace-browse"),
  workspaceCancel: document.getElementById("workspace-cancel"),
  sessions: document.getElementById("sessions"),
  sessionFilter: document.getElementById("session-filter"),
  sessionHover: document.getElementById("session-hover"),
  composer: document.getElementById("composer"),
  settingsButton: document.getElementById("settings-button"),
  settingsDialog: document.getElementById("settings-dialog"),
  settingsForm: document.getElementById("settings-form"),
  settingsCancel: document.getElementById("settings-cancel"),
  factModel: document.getElementById("fact-model"),
  factProvider: document.getElementById("fact-provider"),
  factWorkspace: document.getElementById("fact-workspace"),
  factSession: document.getElementById("fact-session"),
  factVersion: document.getElementById("fact-version"),
  sidebar: document.getElementById("sidebar"),
  sidebarToggle: document.getElementById("sidebar-toggle"),
  queue: document.getElementById("queue"),
  imageDialog: document.getElementById("image-dialog"),
  imageDialogImg: document.getElementById("image-dialog-img"),
  imageDialogClose: document.getElementById("image-dialog-close"),
  imagePrev: document.getElementById("image-prev"),
  imageNext: document.getElementById("image-next"),
  imageCounter: document.getElementById("image-counter"),
  imageZoomIn: document.getElementById("image-zoom-in"),
  imageZoomOut: document.getElementById("image-zoom-out"),
  imageZoomLabel: document.getElementById("image-zoom-label"),
  imageReset: document.getElementById("image-reset"),
  imageDownload: document.getElementById("image-download"),
  findBar: document.getElementById("find-bar"),
  findInput: document.getElementById("find-input"),
  findCount: document.getElementById("find-count"),
  findPrev: document.getElementById("find-prev"),
  findNext: document.getElementById("find-next"),
  findClose: document.getElementById("find-close"),
  mermaidDialog: document.getElementById("mermaid-dialog"),
  mermaidDialogBody: document.getElementById("mermaid-dialog-body"),
  mermaidDialogClose: document.getElementById("mermaid-dialog-close"),
  mermaidZoomIn: document.getElementById("mermaid-zoom-in"),
  mermaidZoomOut: document.getElementById("mermaid-zoom-out"),
  mermaidZoomLabel: document.getElementById("mermaid-zoom-label"),
  mermaidDownloadSvg: document.getElementById("mermaid-download-svg"),
  mermaidDownloadPng: document.getElementById("mermaid-download-png"),
  confirmDialog: document.getElementById("confirm-dialog"),
  confirmForm: document.getElementById("confirm-form"),
  confirmText: document.getElementById("confirm-text"),
  confirmCancel: document.getElementById("confirm-cancel"),
  attachButton: document.getElementById("attach-button"),
  fileInput: document.getElementById("file-input"),
  attachments: document.getElementById("attachments"),
};

let sessionId = null;
let running = false;
let currentModel = "";
let currentWorkspace = "";
/** Folders the window has opened, newest first; the menu lists them like Cline's does. */
let recentWorkspaces = [];
let streaming = null;
let currentTool = null;
let liveWork = null;
let resync = false;
let eventSource = null;
let sessionList = [];
let sessionTitles = new Map();
let sessionQuery = "";
let optimisticTitle = "";
let renamingId = null;
let pendingDelete = null;
let attachments = [];
let attachmentSeq = 0;
let offline = false;
let theme = "light";
let themeMode = "light";
let accent = "cyan";
let fontSize = 14;
let language = "en";
let reasoningEffort = "low";
/** Last state snapshot, so a language switch can rebuild the blocks it produced. */
let lastState = null;
let currentContextWindow = null;
let busyFromState = false;
let queued = [];
let queueSeq = 0;
let lightbox = { images: [], index: 0, scale: 1, x: 0, y: 0, dragging: null };
let findState = { open: false, query: "", matches: [], index: 0 };
let mermaidView = { svg: "", width: 0, height: 0, scale: 1 };

const ACCENTS = ["cyan", "violet", "pink", "ember", "graphite"];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Fill every data-icon slot in static markup with its SVG. */
function hydrateIcons(root = document) {
  for (const slot of root.querySelectorAll("[data-icon]")) {
    slot.innerHTML = icon(slot.dataset.icon, Number(slot.dataset.iconSize) || 14);
  }
}

function iconNode(name, size = 14) {
  const slot = el("span", "icon-slot");
  slot.innerHTML = icon(name, size);
  return slot;
}

/** A user message is either a string or content parts; images stay images in the bubble. */
function userContent(message) {
  if (typeof message.content === "string") return { text: stripContext(message.content), images: [] };
  const parts = Array.isArray(message.content) ? message.content : [];
  const text = parts
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("\n");
  const images = parts
    .filter((part) => part.type === "image" && part.data)
    .map((part) => ({ mediaType: part.mediaType || "image/png", data: part.data }));
  return { text: stripContext(text), images };
}

function formatTokens(n) {
  if (!n) return "0";
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

function formatUsd(value) {
  if (value === null || value === undefined) return "";
  return value < 0.01 ? `$${value.toFixed(4)}` : `$${value.toFixed(2)}`;
}

/* ---- theme and sessions --------------------------------------------------- */

function applyThemeMode(mode) {
  themeMode = mode === "dark" ? "dark" : "light";
  theme = themeMode;
  document.documentElement.dataset.theme = theme;
  try {
    // index.html reads these before the first paint, so the next launch does not flash.
    localStorage.setItem("qiming.theme", theme);
    localStorage.setItem("qiming.themeMode", themeMode);
  } catch {
    // Private mode or a locked-down webview: the sidecar setting still applies.
  }
  for (const button of document.querySelectorAll(".seg[data-theme]")) {
    const active = button.dataset.theme === themeMode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  refreshMermaid(els.conversation);
}

function applyAccent(value) {
  accent = ACCENTS.includes(value) ? value : "cyan";
  document.documentElement.dataset.accent = accent;
  try {
    // index.html reads this before the first paint, so the next launch does not flash.
    localStorage.setItem("qiming.accent", accent);
  } catch {
    // Private mode or a locked-down webview: the sidecar setting still applies.
  }
  for (const button of document.querySelectorAll(".accent-option")) {
    const active = button.dataset.accent === accent;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  refreshMermaid(els.conversation);
}

const FONT_SIZES = [12, 13, 14, 15, 16, 17, 18, 19, 20];
const DEFAULT_FONT_SIZE = 14;

/** The stored value is the body text size in px; the type tokens are written against 15px. */
function applyFontSize(value) {
  const size = FONT_SIZES.includes(Number(value)) ? Number(value) : DEFAULT_FONT_SIZE;
  fontSize = size;
  document.documentElement.dataset.size = String(size);
  document.documentElement.style.setProperty("--font-scale", String(size / 15));
  try {
    localStorage.setItem("qiming.size", String(size));
  } catch {
    // Private mode or a locked-down webview: the sidecar setting still applies.
  }
  if (els.fontSizeSlider) {
    els.fontSizeSlider.value = String(size);
    els.fontSizeSlider.setAttribute("aria-valuetext", `${size}px`);
  }
  if (els.fontSizeValue) els.fontSizeValue.textContent = `${size}px`;
  if (els.fontSizeDown) els.fontSizeDown.disabled = size <= FONT_SIZES[0];
  if (els.fontSizeUp) els.fontSizeUp.disabled = size >= FONT_SIZES[FONT_SIZES.length - 1];
  return size;
}

const REASONING_EFFORTS = ["low", "medium", "high"];
/** The effort chip's label per level; t() maps the English words in the Chinese table. */
function reasoningLabel(value) {
  if (value === "medium") return t("Medium");
  if (value === "high") return t("High");
  return t("Low");
}

/** The effort chip shows the level name; the listbox marks the selected option. */
function applyReasoningEffort(value) {
  reasoningEffort = REASONING_EFFORTS.includes(value) ? value : "low";
  if (els.effortLabel) els.effortLabel.textContent = reasoningLabel(reasoningEffort);
  for (const option of document.querySelectorAll(".effort-option")) {
    const active = option.dataset.effort === reasoningEffort;
    option.classList.toggle("active", active);
    option.setAttribute("aria-selected", String(active));
  }
}

function applyLanguage(value, rerender = true) {
  language = setLanguage(value);
  try {
    localStorage.setItem("qiming.lang", language);
  } catch {
    // Private mode or a locked-down webview: the sidecar setting still applies.
  }
  for (const button of document.querySelectorAll(".seg[data-language]")) {
    const active = button.dataset.language === language;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  translateDocument();
  if (rerender) rerenderLocalized();
}

/** The static markup is translated in place; the blocks and lists code built are rebuilt here. */
function rerenderLocalized() {
  // Turn broadcasts carry no messages, so lastState cannot be replayed; /api/state can. Not while a
  // turn runs though: the rebuild would drop the block that is still streaming.
  if (!running) void restoreFromServer();
  renderSessions();
  if (lastState) updateFacts(lastState);
  renderWorkspace();
  applyReasoningEffort(reasoningEffort);
  renderHint();
}

async function loadSettings() {
  try {
    const response = await fetch("/api/settings");
    if (!response.ok) return;
    const data = await response.json();
    applyThemeMode(data.theme);
    if (data.accent) applyAccent(data.accent);
    if (data.fontSize) applyFontSize(data.fontSize);
    if (data.language) applyLanguage(data.language);
    if (data.reasoningEffort) applyReasoningEffort(data.reasoningEffort);
  } catch {
    // Sidecar not up yet; the default theme stays.
  }
}

/** PUT one or more desktop settings; server-side validation errors surface in the transcript. */
async function saveSetting(patch, failure) {
  try {
    const response = await fetch("/api/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error ?? `request failed (${response.status})`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addInfo(failure ? `${failure} (${message})` : message, "error");
  }
}

async function saveTheme(value) {
  applyThemeMode(value);
  await saveSetting({ theme: value }, t("Could not save the theme"));
}

async function saveAccent(value) {
  applyAccent(value);
  await saveSetting({ accent: value }, t("Could not save the accent"));
}

async function saveFontSize(value) {
  const size = applyFontSize(value);
  await saveSetting({ fontSize: size }, t("Could not save the font size"));
}

async function saveLanguage(value) {
  applyLanguage(value);
  await saveSetting({ language: value }, t("Could not save the language"));
}

function formatWhen(ms) {
  const diff = Math.max(0, Date.now() - ms);
  if (diff < 60_000) return t("Just now");
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)}h ago`;
  return `${Math.round(diff / 86_400_000)}d ago`;
}

function renderSessions() {
  hideSessionHover();
  els.sessions.replaceChildren();
  if (!sessionList.length) {
    els.sessions.append(el("div", "session-empty", t("No sessions in this workspace")));
    return;
  }
  const visible = filterSessions(sessionList, sessionQuery);
  if (!visible.length) {
    els.sessions.append(el("div", "session-empty", t("No matching sessions")));
    return;
  }
  for (const item of visible) {
    const row = el("div", "session-row");
    row.classList.toggle("active", item.id === sessionId);
    if (renamingId === item.id) {
      const input = el("input", "session-input");
      input.value = item.title || "";
      input.maxLength = 200;
      input.spellcheck = false;
      input.setAttribute("aria-label", "Session title");
      let finished = false;
      const commit = async (save) => {
        if (finished) return;
        finished = true;
        renamingId = null;
        const title = input.value.trim();
        if (save && title && title !== (item.title || "")) {
          try {
            await requestJson("PATCH", "/api/session", { id: item.id, title });
            sessionTitles.set(item.id, title);
            sessionList = sessionList.map((entry) => (entry.id === item.id ? { ...entry, title } : entry));
          } catch (error) {
            addInfo(error.message, "error");
          }
        }
        renderSessions();
        renderWhere();
      };
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          void commit(true);
        } else if (event.key === "Escape") {
          event.stopPropagation();
          void commit(false);
        }
      });
      input.addEventListener("blur", () => void commit(true));
      row.append(input);
      els.sessions.append(row);
      requestAnimationFrame(() => {
        input.focus();
        input.select();
      });
      continue;
    }
    const button = el("button", "session");
    button.type = "button";
    button.title = `${item.title || t("Untitled session")} · ${item.turns || 0} ${t("turns")} · ${item.id}`;
    button.append(el("span", "session-title", item.title || t("Untitled session")));
    if (item.id === sessionId && running) {
      const dot = el("span", "session-dot");
      dot.title = t("Running");
      button.append(dot);
    }
    button.append(el("span", "session-meta", formatWhen(item.createdMs)));
    button.addEventListener("click", () => void switchSession(item.id));

    // Actions are siblings of the row button, never nested in it, and surface on hover or focus.
    const actions = el("div", "session-actions");
    const rename = el("button", "session-action");
    rename.type = "button";
    rename.title = t("Rename");
    rename.setAttribute("aria-label", `Rename ${item.title || "session"}`);
    rename.append(iconNode("pencil", 13));
    rename.addEventListener("click", (event) => {
      event.stopPropagation();
      renamingId = item.id;
      renderSessions();
    });
    const remove = el("button", "session-action");
    remove.type = "button";
    remove.title = t("Delete");
    remove.setAttribute("aria-label", `Delete ${item.title || "session"}`);
    remove.append(iconNode("trash", 13));
    remove.addEventListener("click", (event) => {
      event.stopPropagation();
      confirmDeleteSession(item);
    });
    actions.append(rename, remove);
    row.append(button, actions);
    row.addEventListener("mouseenter", () => showSessionHover(row, item));
    row.addEventListener("mouseleave", hideSessionHover);
    els.sessions.append(row);
  }
}

function confirmDeleteSession(item) {
  pendingDelete = item;
  const name = item.title || t("Untitled session");
  els.confirmText.textContent = t("Delete \"{name}\"? Its transcript and logs are removed from disk.").replace("{name}", name);
  els.confirmDialog.showModal();
}

/** A small card beside the sidebar row with the details the row has no room for. */
function showSessionHover(row, item) {
  const card = els.sessionHover;
  if (!card) return;
  card.replaceChildren();
  card.append(el("div", "session-hover-title", item.title || t("Untitled session")));
  const list = el("dl", "session-hover-rows");
  const rows = [
    [t("Turns"), String(item.turns ?? 0)],
    [t("Model"), item.model || "—"],
    [t("Tokens"), formatTokens(item.tokens ?? 0)],
    [t("Cost"), item.costUsd === null || item.costUsd === undefined ? "—" : formatUsd(item.costUsd)],
    [t("Updated"), formatWhen(item.createdMs)],
  ];
  for (const [label, value] of rows) {
    const line = el("div");
    line.append(el("dt", "", label), el("dd", "", value));
    list.append(line);
  }
  card.append(list);
  const rect = row.getBoundingClientRect();
  const left = Math.min(window.innerWidth - 252, rect.right + 10);
  const top = Math.min(window.innerHeight - 130, Math.max(8, rect.top));
  card.style.top = `${Math.max(8, top)}px`;
  card.style.left = `${Math.max(8, left)}px`;
  card.hidden = false;
}

function hideSessionHover() {
  if (els.sessionHover) els.sessionHover.hidden = true;
}

function currentTitle() {
  if (!sessionId) return "";
  return sessionTitles.get(sessionId) || optimisticTitle || "New session";
}

/** Tauri's window title; the browser preview just keeps document.title. */
function setNativeTitle(title) {
  const invoke = tauriInvoke();
  if (!invoke) return;
  void invoke("set_window_title", { title }).catch(() => undefined);
}

/** The Tauri shell's invoke, or null in the browser preview. */
function tauriInvoke() {
  const invoke = window.__TAURI__?.core?.invoke;
  return typeof invoke === "function" ? invoke : null;
}

const WORKSPACES_KEY = "qiming.workspaces";

function loadRecentWorkspaces() {
  try {
    const parsed = JSON.parse(localStorage.getItem(WORKSPACES_KEY) ?? "[]");
    if (Array.isArray(parsed)) recentWorkspaces = parsed.filter((item) => typeof item === "string");
  } catch {
    // Private mode or a corrupted value: the list just starts empty.
  }
}

function rememberWorkspace(path) {
  if (!path) return;
  recentWorkspaces = [path, ...recentWorkspaces.filter((item) => item !== path)].slice(0, 8);
  try {
    localStorage.setItem(WORKSPACES_KEY, JSON.stringify(recentWorkspaces));
  } catch {
    // Storage unavailable: the list still works for this window.
  }
}

/** The last path segment is the name, the way Cline's workspace chip labels the folder. */
function workspaceLabelOf(path) {
  const trimmed = path.trim().replace(/[\/]+$/, "");
  const parts = trimmed.split(/[\/]/);
  return parts[parts.length - 1] || trimmed || t("Workspace");
}

async function switchWorkspace(cwd) {
  if (!cwd || cwd === currentWorkspace) return;
  try {
    await postJson("/api/workspace", { cwd });
    rememberWorkspace(cwd);
    renderWorkspaceMenu();
  } catch (error) {
    addInfo(error.message, "error");
  }
}

function renderWorkspaceMenu() {
  if (!els.workspaceMenu) return;
  els.workspaceMenu.replaceChildren();
  const paths = recentWorkspaces.includes(currentWorkspace) || !currentWorkspace
    ? recentWorkspaces
    : [currentWorkspace, ...recentWorkspaces];
  for (const path of paths) {
    const option = el("button", "workspace-option");
    option.type = "button";
    option.setAttribute("role", "menuitemradio");
    option.title = path;
    const active = path === currentWorkspace;
    option.setAttribute("aria-checked", String(active));
    if (active) option.setAttribute("aria-current", "true");
    option.append(iconNode("folder", 13), el("span", "workspace-option-label", workspaceLabelOf(path)));
    option.addEventListener("click", () => {
      setWorkspaceMenu(false);
      void switchWorkspace(path);
    });
    els.workspaceMenu.append(option);
  }
  els.workspaceMenu.append(el("div", "workspace-divider"));
  const open = el("button", "workspace-option");
  open.type = "button";
  open.setAttribute("role", "menuitem");
  open.append(iconNode("folder-plus", 13), el("span", "workspace-option-label", t("Open folder…")));
  open.addEventListener("click", () => {
    setWorkspaceMenu(false);
    // The desktop shell opens the native folder picker; the browser preview falls back to the
    // path dialog, which is also what a shell without the permission lands on.
    if (tauriInvoke()) void pickWorkspace();
    else openWorkspaceDialog();
  });
  els.workspaceMenu.append(open);
}

/** Open the workspace menu above its chip; the composer clips overflow, so place it there. */
function setWorkspaceMenu(open) {
  if (!els.workspaceMenu || !els.workspaceButton) return;
  if (open) {
    renderWorkspaceMenu();
    const trigger = els.workspaceButton.getBoundingClientRect();
    const composer = els.composer.getBoundingClientRect();
    els.workspaceMenu.style.left = `${Math.max(0, trigger.left - composer.left)}px`;
    els.workspaceMenu.style.bottom = `${composer.bottom - trigger.top + 6}px`;
  }
  els.workspaceMenu.hidden = !open;
  els.workspaceButton.setAttribute("aria-expanded", String(open));
  els.workspaceButton.classList.toggle("active", open);
}

function openWorkspaceDialog() {
  els.workspaceInput.value = currentWorkspace;
  els.workspaceDialog.showModal();
  els.workspaceInput.focus();
  els.workspaceInput.select();
}

/**
 * Open the native "open folder" dialog and switch the workspace to the pick.
 * `onPicked` keeps the path in the dialog instead of committing it (Browse inside the dialog).
 */
async function pickWorkspace({ onPicked } = {}) {
  const invoke = tauriInvoke();
  if (!invoke) {
    openWorkspaceDialog();
    return;
  }
  let picked;
  try {
    picked = await invoke("pick_workspace_directory", { initialPath: currentWorkspace });
  } catch (error) {
    // A shell that refuses the command (e.g. an old build without the ACL permission) still lets
    // the workspace change through the path dialog.
    addInfo(error?.message ?? String(error), "error");
    openWorkspaceDialog();
    return;
  }
  const cwd = typeof picked === "string" ? picked.trim() : "";
  if (!cwd || cwd === currentWorkspace) return;
  if (onPicked) {
    onPicked(cwd);
    return;
  }
  await switchWorkspace(cwd);
}

/** The workspace chip names the folder the agent runs in; the tooltip carries the full path. */
function renderWorkspace() {
  if (!els.workspaceLabel) return;
  els.workspaceLabel.textContent = workspaceLabelOf(currentWorkspace);
  els.workspaceButton.title = currentWorkspace || t("Change workspace");
  els.workspaceButton.setAttribute("aria-label", `${t("Change workspace")} — ${currentWorkspace}`);
  renderWorkspaceMenu();
}

/** The top bar names the session; the window title follows it for screen readers and the OS. */
function renderWhere() {
  const title = currentTitle();
  // "New session" is the unnamed sentinel; the bar shows it in the interface language.
  const shown = title === "New session" ? t("New session") : title;
  els.whereTitle.textContent = shown;
  els.whereTitle.title = shown;
  const full = title && title !== "New session" ? `Qiming — ${title}` : "Qiming";
  document.title = full;
  setNativeTitle(full);
}

async function refreshSessions() {
  try {
    const response = await fetch("/api/sessions");
    if (!response.ok) return;
    const data = await response.json();
    sessionList = data.sessions ?? [];
    sessionTitles = new Map(sessionList.map((item) => [item.id, item.title]));
    renderSessions();
    renderWhere();
  } catch {
    // The offline banner already says the sidecar is gone.
  }
}

async function switchSession(id) {
  if (id === sessionId || running) return;
  try {
    await postJson("/api/session", { id });
  } catch (error) {
    addInfo(error.message, "error");
  }
}

function updateFacts(state) {
  els.factModel.textContent = state.model ?? "";
  els.factProvider.textContent = state.provider ?? "";
  els.factWorkspace.textContent = state.cwd ?? "";
  els.factSession.textContent = state.sessionId ?? "";
  els.factVersion.textContent = `v${state.version}`;
}

/* ---- scrolling ----------------------------------------------------------- */

// Sticking to the bottom is an intent, not a position: only a real upward scroll releases it.
let sticky = true;
let lastScrollTop = 0;

function scrollDistance() {
  const node = els.scroll;
  return node.scrollHeight - node.scrollTop - node.clientHeight;
}

function setScrollButton(visible) {
  const button = els.scrollBottom;
  if (!button) return;
  button.classList.toggle("active", visible);
  button.tabIndex = visible ? 0 : -1;
}

function onScroll() {
  const node = els.scroll;
  const scrolledUp = node.scrollTop < lastScrollTop - 1;
  lastScrollTop = node.scrollTop;
  const distance = scrollDistance();
  sticky = nextSticky({ distance, scrolledUp, sticky });
  setScrollButton(shouldShowScrollButton(distance));
}

function scrollToBottom(force) {
  if (!force && !sticky) return;
  sticky = true;
  els.scroll.scrollTop = els.scroll.scrollHeight;
  lastScrollTop = els.scroll.scrollTop;
  setScrollButton(false);
}

function scrollToLatest() {
  sticky = true;
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  els.scroll.scrollTo({ top: els.scroll.scrollHeight, behavior: reduce ? "auto" : "smooth" });
  setScrollButton(false);
}

/* ---- conversation blocks ------------------------------------------------- */

async function copyWithFeedback(button, text, defaultTitle = t("Copy message"), size = 14) {
  let copied = true;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    copied = false;
  }
  button.innerHTML = icon(copied ? "check" : "x", size);
  button.title = copied ? t("Copied") : t("Copy failed");
  button.classList.toggle("copied", copied);
  setTimeout(() => {
    button.innerHTML = icon("copy", size);
    button.title = defaultTitle;
    button.classList.remove("copied");
  }, 1200);
}

function actionButton(iconName, title, size = 14) {
  const button = el("button", "msg-action");
  button.type = "button";
  button.title = title;
  button.setAttribute("aria-label", title);
  button.innerHTML = icon(iconName, size);
  return button;
}

/** Quiet actions that appear on hover or keyboard focus, floating under the message. */
function addMessageActions(root, getText, getCode = null) {
  const actions = el("div", "msg-actions");
  const copy = actionButton("copy", t("Copy message"));
  copy.addEventListener("click", () => void copyWithFeedback(copy, getText()));
  actions.append(copy);
  let code = null;
  if (getCode) {
    code = actionButton("code", t("Copy code"));
    code.addEventListener("click", () => void copyWithFeedback(code, getCode(), t("Copy code")));
    code.hidden = !getCode();
    actions.append(code);
  }
  root.append(actions);
  return { root: actions, copy, code };
}

function addUser(text, images = []) {
  closeLiveWork();
  const root = el("div", "msg user");
  const who = el("div", "who", t("you"));
  const bubble = el("div", "bubble");
  if (!images.length) {
    bubble.textContent = text;
  } else {
    if (text) bubble.append(el("div", "bubble-text", text));
    for (const image of images) {
      const img = document.createElement("img");
      img.className = "md-image";
      img.src = `data:${image.mediaType};base64,${image.data}`;
      img.alt = "attached image";
      bubble.append(img);
    }
  }
  root.append(who, bubble);
  const actions = addMessageActions(root, () => text);
  if (text) {
    const edit = actionButton("pencil", "Edit message");
    edit.addEventListener("click", () => editMessage(text));
    actions.root.append(edit);
  }
  els.conversation.append(root);
  els.empty.hidden = true;
  scrollToBottom(false);
  return root;
}

function addAssistant(text = "", reasoning = "") {
  const root = el("div", "msg assistant");
  const details = el("details", "reasoning");
  const summary = el("summary", "reasoning-summary");
  const label = el("span", "reasoning-label", t("Thinking"));
  summary.append(iconNode("brain", 14), label, iconNode("chevron-down", 13));
  const reasoningNode = document.createTextNode(reasoning);
  const reasoningBody = el("div", "reasoning-body");
  reasoningBody.append(reasoningNode);
  details.append(summary, reasoningBody);
  details.hidden = !reasoning;
  const body = el("div", "body");
  body.innerHTML = markdown(text);
  hydrateMermaid(body);
  const block = {
    root,
    details,
    label,
    reasoningNode,
    body,
    text,
    reasoning,
    caret: null,
    actions: null,
    userToggled: false,
    reasoningStartedAt: 0,
    reasoningMs: null,
  };
  // A click on the summary (mouse or keyboard) marks the disclosure as user-owned.
  summary.addEventListener("click", () => {
    block.userToggled = true;
  });
  root.append(el("div", "who", "qiming"), details, body);
  block.actions = addMessageActions(root, () => block.text, () => extractCodeBlocks(block.text));
  // Retry is only offered on the newest assistant reply (CSS hides it on earlier ones).
  const retry = actionButton("refresh", t("Retry"));
  retry.classList.add("retry-action");
  retry.addEventListener("click", () => retryLastTurn());
  block.actions.root.append(retry);
  els.conversation.append(root);
  els.empty.hidden = true;
  scrollToBottom(false);
  return block;
}

/** Keep the "Copy code" action in step with the text, including while it streams. */
function syncAssistantActions(block) {
  if (!block.actions?.code) return;
  block.actions.code.hidden = !extractCodeBlocks(block.text);
}

/** Actions are suppressed while streaming: copying a half-written reply is never what you want. */
function beginAssistant() {
  closeLiveWork();
  const block = addAssistant();
  block.actions.root.hidden = true;
  return block;
}

function startReasoning(block) {
  if (block.reasoningStartedAt) return;
  block.reasoningStartedAt = Date.now();
  block.label.classList.add("streaming");
  // While the trace streams it is worth reading, unless the user chose a state for it.
  if (!block.userToggled) block.details.open = true;
}

/** Flush the trace and switch the label from the running shimmer to its duration. */
function finishReasoning(block) {
  if (block.reasoningStartedAt) {
    block.reasoningMs = Date.now() - block.reasoningStartedAt;
    block.reasoningStartedAt = 0;
  }
  block.label.classList.remove("streaming");
  block.label.textContent = formatThoughtLabel(block.reasoningMs, currentLanguage());
  // A finished trace folds back into its summary unless the user opened or closed it by hand.
  if (block.reasoning && !block.userToggled) block.details.open = false;
  block.reasoningNode.textContent = block.reasoning;
}

function setCaret(block, show) {
  if (block.caret) {
    block.caret.remove();
    block.caret = null;
  }
  if (show) {
    block.caret = el("span", "caret");
    block.body.append(block.caret);
  }
}

/* ---- tool runs ------------------------------------------------------------ */

/**
 * Consecutive tool calls share one `.work` block: a summary row (hidden while only one call ran)
 * and a body of compact tool rows. Replayed history passes no timing, so its summary shows the
 * count alone; a live run counts up and then reports how long it took.
 */
function createWorkBlock() {
  const root = el("div", "work");
  root.dataset.count = "0";
  const head = el("button", "work-head");
  head.type = "button";
  head.setAttribute("aria-expanded", "true");
  const label = el("span", "work-label", "");
  head.append(iconNode("chevron-down", 13), label);
  const body = el("div", "work-body");
  root.append(head, body);
  const work = {
    root,
    head,
    label,
    body,
    count: 0,
    startedAt: Date.now(),
    finishedAt: 0,
    finished: false,
    open: true,
    timer: null,
  };
  head.addEventListener("click", () => setWorkOpen(work, !work.open));
  // Tick the summary once a second while the run is live, like a stopwatch.
  work.timer = setInterval(() => {
    if (!work.finished) updateWorkLabel(work);
  }, 1000);
  els.conversation.append(root);
  els.empty.hidden = true;
  return work;
}

function updateWorkLabel(work) {
  work.root.dataset.count = String(work.count);
  const elapsed = work.finished
    ? work.finishedAt > 0
      ? work.finishedAt - work.startedAt
      : null
    : Date.now() - work.startedAt;
  work.label.textContent = workSummaryLabel({
    count: work.count,
    durationMs: elapsed,
    running: !work.finished,
    lang: currentLanguage(),
  });
}

function setWorkOpen(work, open) {
  work.open = open;
  work.body.hidden = !open;
  work.head.setAttribute("aria-expanded", String(open));
  work.root.classList.toggle("open", open);
}

function finishWork(work, timed = true) {
  if (work.finished) return;
  work.finished = true;
  work.finishedAt = timed ? Date.now() : 0;
  if (work.timer) {
    clearInterval(work.timer);
    work.timer = null;
  }
  updateWorkLabel(work);
  // A finished run with more than one call collapses to its summary; while it ran it stayed open.
  if (work.count >= 2) setWorkOpen(work, false);
}

function closeLiveWork(timed = true) {
  if (!liveWork) return;
  finishWork(liveWork, timed);
  liveWork = null;
}

/** Append a tool row to the current run of consecutive calls, starting one when needed. */
function attachToolRow(name, command, live = true) {
  if (!liveWork) liveWork = createWorkBlock();
  const row = addTool(name, command, liveWork.body, live);
  liveWork.count += 1;
  updateWorkLabel(liveWork);
  return row;
}

function addTool(name, command, parent = els.conversation, live = true) {
  // Replayed history is not live: its row never spins and never opens on its own.
  const root = el("div", live ? "tool running" : "tool done");
  // A div with role=button so the copy control can sit inside the row without nesting buttons.
  const head = el("div", "tool-head");
  head.setAttribute("role", "button");
  head.tabIndex = 0;
  head.setAttribute("aria-expanded", "false");
  const { label: toolLabel, icon: toolIcon } = classifyTool(name, command, currentLanguage());
  const dot = el("span", "dot");
  const stateBox = el("span", "tool-state");
  const iconSlot = el("span", "tool-icon");
  iconSlot.append(iconNode(toolIcon, 13));
  stateBox.append(dot, iconSlot);
  const label = el("span", "tool-name", toolLabel);
  label.title = name;
  const commandNode = el("span", "tool-command");
  if (command) {
    // The semantic label already names the action; a shell prompt would just add noise.
    commandNode.append(document.createTextNode(command));
  } else {
    commandNode.hidden = true;
  }
  const commandCopy = el("button", "tool-cmd-copy");
  commandCopy.type = "button";
  commandCopy.title = t("Copy command");
  commandCopy.setAttribute("aria-label", t("Copy command"));
  commandCopy.innerHTML = icon("copy", 12);
  commandCopy.hidden = !command;
  commandCopy.addEventListener("click", (event) => {
    event.stopPropagation();
    if (command) void copyWithFeedback(commandCopy, command, t("Copy command"), 12);
  });
  const meta = el("span", "meta", t("Running"));
  const chev = el("span", "chev");
  chev.append(iconNode("chevron-down", 13));
  head.append(stateBox, label, commandNode, commandCopy, meta, chev);

  const body = el("div", "tool-body");
  const copy = el("button", "tool-copy");
  copy.type = "button";
  copy.title = t("Copy output");
  copy.setAttribute("aria-label", t("Copy output"));
  copy.innerHTML = icon("copy", 12);
  copy.addEventListener("click", () => {
    const output = pre.textContent ?? "";
    if (output) void copyWithFeedback(copy, output, t("Copy output"), 12);
  });
  const pre = el("pre");
  body.append(copy, pre);
  root.append(head, body);
  root.classList.add("empty-output");
  parent.append(root);
  els.empty.hidden = true;

  let expanded = false;
  let userToggled = false;
  const setOpen = (open) => {
    expanded = open;
    root.classList.toggle("open", open);
    head.setAttribute("aria-expanded", String(open));
  };
  const toggle = () => {
    userToggled = true;
    setOpen(!expanded);
  };
  // A live command opens its terminal panel as soon as there is output, like Cline; a toggle by
  // the user sticks for the rest of the row's life.
  const autoOpen = () => {
    if (live && !userToggled && !root.classList.contains("empty-output")) setOpen(true);
  };
  head.addEventListener("click", toggle);
  head.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    toggle();
  });

  return {
    root,
    pre,
    setOutput(output) {
      const text = output.replace(/\n+$/, "");
      pre.textContent = text;
      root.classList.toggle("empty-output", !text);
      autoOpen();
    },
    addOutput(chunk) {
      pre.textContent += chunk;
      if (pre.textContent) root.classList.remove("empty-output");
      autoOpen();
      pre.scrollTop = pre.scrollHeight;
      scrollToBottom(false);
    },
    done(exitCode, duration) {
      root.classList.remove("running", "done", "failed");
      root.classList.add(exitCode === 0 ? "done" : "failed");
      meta.textContent = toolMetaLabel(exitCode, duration, currentLanguage());
      scrollToBottom(false);
    },
  };
}

function addInfo(text, kind = "", retryable = false) {
  closeLiveWork();
  const root = el("div", `info ${kind}`.trim());
  if (kind === "error") root.append(iconNode("alert", 14));
  root.append(el("span", "info-text", text));
  if (kind === "error") {
    const copy = el("button", "info-copy");
    copy.type = "button";
    copy.title = t("Copy error");
    copy.setAttribute("aria-label", t("Copy error"));
    copy.innerHTML = icon("copy", 12);
    copy.addEventListener("click", () => void copyWithFeedback(copy, text, t("Copy error"), 12));
    root.append(copy);
  }
  if (retryable) {
    const retry = el("button", "info-retry");
    retry.type = "button";
    retry.title = t("Retry the last message");
    retry.append(iconNode("refresh", 12), el("span", "", t("Retry")));
    retry.addEventListener("click", () => retryLastTurn());
    root.append(retry);
  }
  els.conversation.append(root);
  // A notice is part of the conversation: the welcome screen steps aside so it cannot sit on top.
  els.empty.hidden = true;
  scrollToBottom(false);
  return root;
}

function clearConversation() {
  if (liveWork) finishWork(liveWork, false);
  els.conversation.replaceChildren();
  streaming = null;
  currentTool = null;
  liveWork = null;
}

/* ---- state and events ---------------------------------------------------- */

function renderMessages(messages) {
  clearConversation();
  const pending = new Map();
  for (const message of messages) {
    if (message.role === "user") {
      const { text, images } = userContent(message);
      if (!text.trim() && !images.length) continue;
      if (text.trim().startsWith("[harness]") && !images.length) continue;
      closeLiveWork(false);
      addUser(text, images);
    } else if (message.role === "assistant") {
      if ((message.reasoning ?? "") || (message.content ?? "").trim()) {
        closeLiveWork(false);
        addAssistant(message.content ?? "", message.reasoning ?? "");
      }
      for (const call of message.toolCalls ?? []) {
        let command = "";
        try {
          command = JSON.parse(call.arguments || "{}").command ?? "";
        } catch {
          command = call.arguments ?? "";
        }
        pending.set(call.id, attachToolRow(call.name, command, false));
      }
    } else if (message.role === "tool") {
      // A tool result in the transcript ends with an exit note; that is what colours the row.
      const exitCode = toolExitCode(message.content);
      const row = pending.get(message.toolCallId);
      if (row) {
        row.setOutput(message.content);
        row.done(exitCode, null);
        pending.delete(message.toolCallId);
      } else {
        const fallback = attachToolRow("tool", "", false);
        fallback.setOutput(message.content);
        fallback.done(exitCode, null);
      }
    }
  }
  closeLiveWork(false);
  els.empty.hidden = messages.length > 0;
  scrollToBottom(true);
  // An open find bar re-runs against the rebuilt transcript.
  refreshFind();
}


function applyState(state) {
  lastState = state;
  const wasRunning = running;
  const wasBusy = busyFromState;
  busyFromState = Boolean(state.busy);
  running = busyFromState;
  document.body.classList.toggle("is-running", running);
  currentModel = state.model;
  currentWorkspace = state.cwd;
  renderWorkspace();
  els.version.textContent = `v${state.version}`;
  els.statusModel.textContent = `${state.model} · ${state.provider}`;
  els.stop.hidden = !running;
  currentContextWindow = typeof state.contextWindow === "number" ? state.contextWindow : null;
  applyReasoningEffort(state.reasoningEffort ?? "low");
  updateSendState();
  renderHint();

  const changed = state.sessionId !== sessionId;
  sessionId = state.sessionId;
  updateFacts(state);
  if (changed) {
    optimisticTitle = "";
    queued = [];
    renderQueue();
    renderSessions();
    renderWhere();
    loadDraft();
    void refreshSessions();
  } else if (wasRunning !== running) {
    // The running dot beside the active session appears and clears with the turn.
    renderSessions();
  }
  // Events already build the live conversation; re-render for a new session, a fresh page,
  // or after an SSE reconnect where events may have been missed. Turn broadcasts carry no
  // messages, so a state without them leaves the live view alone.
  const messages = Array.isArray(state.messages) ? state.messages : null;
  const emptyPage = els.conversation.childElementCount === 0 && messages !== null && messages.length > 0;
  if ((changed || emptyPage || resync) && messages !== null) {
    resync = false;
    renderMessages(messages);
  }
  // The sidecar's "busy: false" broadcast is the one reliable signal that it is ready again.
  if (wasBusy && !busyFromState) flushQueue();
}

let streamTimer = null;
function scheduleStreamRender(block) {
  if (streamTimer) return;
  streamTimer = setTimeout(() => {
    streamTimer = null;
    if (!block.root.isConnected) return;
    block.body.innerHTML = markdown(block.text);
    hydrateMermaid(block.body);
    syncAssistantActions(block);
    setCaret(block, running);
    scrollToBottom(false);
  }, 60);
}

const reasoningTimers = new WeakMap();
function scheduleReasoningRender(block) {
  if (reasoningTimers.has(block)) return;
  reasoningTimers.set(
    block,
    setTimeout(() => {
      reasoningTimers.delete(block);
      if (!block.root.isConnected) return;
      block.reasoningNode.textContent = block.reasoning;
      scrollToBottom(false);
    }, 60),
  );
}

function handleEvent(event) {
  switch (event.type) {
    case "turn-start": {
      running = true;
      document.body.classList.add("is-running");
      els.stop.hidden = false;
      updateSendState();
      renderHint();
      renderSessions();
      break;
    }
    case "text-delta": {
      if (!streaming) streaming = beginAssistant();
      streaming.text += event.delta;
      scheduleStreamRender(streaming);
      break;
    }
    case "reasoning-delta": {
      if (!streaming) streaming = beginAssistant();
      streaming.reasoning += event.delta;
      streaming.details.hidden = false;
      startReasoning(streaming);
      scheduleReasoningRender(streaming);
      break;
    }
    case "tool-start": {
      if (streaming) {
        streaming.actions.root.hidden = false;
        syncAssistantActions(streaming);
        finishReasoning(streaming);
        setCaret(streaming, false);
        streaming = null;
      }
      const command = typeof event.args?.command === "string" ? event.args.command : "";
      currentTool = attachToolRow(event.name, command);
      scrollToBottom(false);
      break;
    }
    case "tool-output": {
      if (currentTool) currentTool.addOutput(event.delta);
      break;
    }
    case "tool-end": {
      if (currentTool) {
        currentTool.setOutput(event.result);
        currentTool.done(event.exitCode, event.durationMs);
        currentTool = null;
      }
      break;
    }
    case "note":
      addInfo(event.text);
      break;
    case "done": {
      running = false;
      document.body.classList.remove("is-running");
      els.stop.hidden = true;
      updateSendState();
      renderHint();
      renderSessions();
      if (streaming) {
        streaming.body.innerHTML = markdown(streaming.text);
        hydrateMermaid(streaming.body);
        streaming.actions.root.hidden = false;
        syncAssistantActions(streaming);
        finishReasoning(streaming);
        setCaret(streaming, false);
        streaming = null;
      }
      closeLiveWork();
      // The agent emits an `error` event before this one; only the abort needs a line here.
      if (event.status === "aborted") addInfo(t("Turn stopped"));
      refreshFind();
      void refreshSessions();
      break;
    }
    case "error":
      addInfo(event.message, "error", true);
      break;
    default:
      break;
  }
}

/* ---- requests ------------------------------------------------------------ */

async function requestJson(method, path, body) {
  const response = await fetch(path, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `request failed (${response.status})`);
  return data;
}

const postJson = (path, body) => requestJson("POST", path, body);

/* ---- attachments --------------------------------------------------------- */

const MAX_ATTACHMENTS = 4;
const MAX_ATTACHMENT_BYTES = 6 * 1024 * 1024;

function readImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const match = /^data:([^;,]+);base64,(.*)$/.exec(String(reader.result ?? ""));
      if (!match) return reject(new Error("That file is not an image"));
      resolve({ mediaType: match[1], data: match[2] });
    };
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the image"));
    reader.readAsDataURL(file);
  });
}

async function addAttachments(files) {
  for (const file of files) {
    if (!file.type.startsWith("image/")) continue;
    if (attachments.length >= MAX_ATTACHMENTS) {
      addInfo(`Up to ${MAX_ATTACHMENTS} images can be attached to one message`, "error");
      break;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      addInfo(`${file.name || "That image"} is too large (limit 6 MB)`, "error");
      continue;
    }
    try {
      const { mediaType, data } = await readImageFile(file);
      attachmentSeq += 1;
      attachments.push({ id: attachmentSeq, mediaType, data, name: file.name || "pasted image" });
    } catch (error) {
      addInfo(error.message, "error");
    }
  }
  renderAttachments();
  updateSendState();
}

function renderAttachments() {
  if (!els.attachments) return;
  els.attachments.replaceChildren();
  els.attachments.hidden = attachments.length === 0;
  for (const image of attachments) {
    const chip = el("div", "attachment");
    const preview = document.createElement("img");
    preview.src = `data:${image.mediaType};base64,${image.data}`;
    preview.alt = image.name;
    const remove = el("button", "attachment-remove");
    remove.type = "button";
    remove.title = t("Remove image");
    remove.setAttribute("aria-label", `Remove ${image.name}`);
    remove.append(iconNode("x", 12));
    remove.addEventListener("click", () => {
      attachments = attachments.filter((entry) => entry.id !== image.id);
      renderAttachments();
      updateSendState();
    });
    chip.append(preview, remove);
    els.attachments.append(chip);
  }
}

function updateSendState() {
  // Sending while a turn runs queues the message instead of being blocked.
  const hasContent = Boolean(els.input.value.trim()) || attachments.length > 0;
  els.send.disabled = !hasContent;
  // While a turn runs the stop button owns the send slot; send only comes back when there is
  // something to queue (Cline's composer behaves the same way).
  els.send.hidden = running && !hasContent;
}

/* ---- drafts -------------------------------------------------------------- */

function draftKey() {
  return `qiming.draft:${sessionId || "new"}`;
}

function saveDraft() {
  try {
    localStorage.setItem(draftKey(), els.input.value);
  } catch {
    // Storage may be unavailable; losing a draft is not worth an error.
  }
}

function loadDraft() {
  let value = "";
  try {
    value = localStorage.getItem(draftKey()) ?? "";
  } catch {
    value = "";
  }
  if (els.input.value === value) return;
  els.input.value = value;
  resizeInput();
}

function clearDraft() {
  try {
    localStorage.removeItem(draftKey());
  } catch {
    // Nothing to clear.
  }
}

/** Put a sent message back in the composer for editing; sending stays up to the user. */
function editMessage(text) {
  els.input.value = text;
  resizeInput();
  saveDraft();
  els.input.focus();
  els.input.setSelectionRange(text.length, text.length);
}

/* ---- prompt queue and retry ---------------------------------------------- */

function renderQueue() {
  const root = els.queue;
  if (!root) return;
  root.replaceChildren();
  root.hidden = queued.length === 0;
  for (const item of queued) {
    const chip = el("div", "queue-item");
    chip.title = t("Queued · sends after this turn finishes");
    chip.append(el("span", "queue-tag", t("Queued")));
    chip.append(el("span", "queue-text", queueLabel(item.text)));
    const remove = el("button", "queue-remove");
    remove.type = "button";
    remove.title = t("Remove from queue");
    remove.setAttribute("aria-label", `Remove ${queueLabel(item.text, 40)} from queue`);
    remove.append(iconNode("x", 12));
    remove.addEventListener("click", () => {
      queued = removeQueued(queued, item.id);
      renderQueue();
    });
    chip.append(remove);
    root.append(chip);
  }
  renderHint();
}

/** Send the next queued prompt once the sidecar is idle again. */
function flushQueue() {
  if (running || offline) return;
  const next = dequeue(queued);
  if (!next) return;
  renderQueue();
  void dispatchMessage(next.text, next.images);
}

/** Put a message that failed to send back where it was, so nothing is lost. */
function restoreComposer(text, images) {
  if (text && !els.input.value.trim()) {
    els.input.value = text;
    resizeInput();
    saveDraft();
  }
  for (const image of images ?? []) {
    if (attachments.length >= MAX_ATTACHMENTS) break;
    if (attachments.some((item) => item.data === image.data)) continue;
    attachmentSeq += 1;
    attachments.push({ id: attachmentSeq, mediaType: image.mediaType, data: image.data, name: "image" });
  }
  renderAttachments();
  updateSendState();
}

async function dispatchMessage(text, images) {
  addUser(text, images);
  scrollToBottom(true);
  updateSendState();
  try {
    await postJson("/api/message", { text, images });
  } catch (error) {
    addInfo(error.message, "error");
    if (error instanceof TypeError) showOffline(true);
    restoreComposer(text, images);
  }
}

/** Re-render the conversation from the sidecar; used when a request fails after local edits. */
async function restoreFromServer() {
  try {
    const response = await fetch("/api/state");
    if (!response.ok) return;
    const data = await response.json();
    if (Array.isArray(data.messages)) renderMessages(data.messages);
  } catch {
    // The offline banner already explains that the sidecar is gone.
  }
}

async function send() {
  const text = els.input.value.trim();
  if (!text && !attachments.length) return;
  const firstMessage = els.conversation.childElementCount === 0;
  const images = attachments.map(({ mediaType, data }) => ({ mediaType, data }));
  els.input.value = "";
  attachments = [];
  renderAttachments();
  resizeInput();
  clearDraft();
  if (running) {
    // A turn is in flight: hold the message and send it when the turn ends.
    queueSeq += 1;
    enqueue(queued, { id: queueSeq, text, images });
    renderQueue();
    return;
  }
  if (firstMessage && text && sessionId && !sessionTitles.get(sessionId)) {
    optimisticTitle = sessionTitleFromPrompt(text);
    renderWhere();
  }
  await dispatchMessage(text, images);
}

/** Abort the running turn and drop anything typed for later. */
function abortTurn() {
  if (queued.length) {
    queued = [];
    renderQueue();
    addInfo(t("Queued messages cleared"));
  }
  void postJson("/api/abort").catch(() => undefined);
}

/** Drop the DOM blocks after the last user message before asking the model again. */
function rollbackAfterLastUser() {
  if (liveWork) finishWork(liveWork, false);
  liveWork = null;
  streaming = null;
  currentTool = null;
  const nodes = [...els.conversation.children];
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const node = nodes[index];
    if (node.classList.contains("msg") && node.classList.contains("user")) break;
    node.remove();
  }
}

function retryLastTurn() {
  if (running) return;
  rollbackAfterLastUser();
  void postJson("/api/retry").catch(async (error) => {
    // The optimistic rollback removed blocks; put the real transcript back before reporting.
    await restoreFromServer();
    addInfo(error instanceof Error ? error.message : String(error), "error");
  });
}

function resizeInput() {
  els.input.style.height = "auto";
  els.input.style.height = `${Math.min(240, els.input.scrollHeight)}px`;
  updateSendState();
}

/* ---- code blocks and images ---------------------------------------------- */

async function copyCode(button, text) {
  let copied = true;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    copied = false;
  }
  button.innerHTML = `${icon(copied ? "check" : "x", 12)}<span>${copied ? t("Copied") : t("Copy failed")}</span>`;
  setTimeout(() => {
    button.innerHTML = `${icon("copy", 12)}<span>${t("Copy")}</span>`;
  }, 1400);
}

function applyLightboxZoom() {
  const img = els.imageDialogImg;
  if (!img) return;
  img.style.transform = `translate(${lightbox.x}px, ${lightbox.y}px) scale(${lightbox.scale})`;
  img.classList.toggle("zoomed", lightbox.scale > 1);
  if (els.imageZoomLabel) els.imageZoomLabel.textContent = `${Math.round(lightbox.scale * 100)}%`;
}

function renderLightbox() {
  const { images, index } = lightbox;
  const image = images[index];
  if (!image) return;
  els.imageDialogImg.src = image.currentSrc || image.src;
  els.imageDialogImg.alt = image.alt || "";
  // A new picture starts at 100%: carrying the previous zoom over would be disorienting.
  lightbox.scale = 1;
  lightbox.x = 0;
  lightbox.y = 0;
  lightbox.dragging = null;
  applyLightboxZoom();
  const many = images.length > 1;
  if (els.imagePrev) els.imagePrev.hidden = !many;
  if (els.imageNext) els.imageNext.hidden = !many;
  if (els.imageCounter) {
    els.imageCounter.hidden = !many;
    els.imageCounter.textContent = many ? `${index + 1} / ${images.length}` : "";
  }
}

function showImage(image) {
  if (!image || !els.imageDialog) return;
  const images = [...els.conversation.querySelectorAll("img.md-image")];
  lightbox = { images, index: Math.max(0, images.indexOf(image)), scale: 1, x: 0, y: 0, dragging: null };
  renderLightbox();
  els.imageDialog.showModal();
}

function stepLightbox(delta) {
  if (lightbox.images.length < 2) return;
  lightbox.index = stepIndex(lightbox.index, delta, lightbox.images.length);
  renderLightbox();
}

function zoomLightbox(delta) {
  const next = zoomBy(lightbox.scale, delta);
  lightbox.scale = next.scale;
  if (!next.panning) {
    lightbox.x = 0;
    lightbox.y = 0;
  }
  applyLightboxZoom();
}

function resetLightboxZoom() {
  lightbox.scale = 1;
  lightbox.x = 0;
  lightbox.y = 0;
  lightbox.dragging = null;
  applyLightboxZoom();
}

function downloadLightboxImage() {
  const image = lightbox.images[lightbox.index];
  const src = image ? image.currentSrc || image.src : "";
  if (!src) return;
  const link = el("a");
  link.href = src;
  link.download = imageFileName(src, image.alt || "");
  document.body.append(link);
  link.click();
  link.remove();
}

/* ---- find in conversation ------------------------------------------------ */

/** Text the reader can actually see right now: closed tool output and unopened sources do not count. */
function visibleForSearch(node) {
  const parent = node.parentElement;
  if (!parent) return false;
  if (parent.closest("script, style, [hidden]")) return false;
  const source = parent.closest(".mermaid-source");
  if (source && !source.closest(".mermaid-block.show-source")) return false;
  const body = parent.closest(".tool-body");
  if (body && !body.closest(".tool.open")) return false;
  const reasoning = parent.closest("details.reasoning");
  if (reasoning && !reasoning.open) return false;
  return true;
}

/** Every text hit inside the transcript as a Range; the CSS Highlight API paints them later. */
function searchRanges(root, query) {
  const matches = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      return visibleForSearch(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const start of findOccurrences(node.nodeValue, query)) {
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + query.length);
      matches.push({ range });
    }
  }
  return matches;
}

function paintFindHighlights() {
  const api = typeof CSS === "undefined" ? null : CSS;
  if (!api?.highlights || typeof Highlight !== "function") return;
  if (!findState.matches.length) {
    api.highlights.delete("qiming-find");
    api.highlights.delete("qiming-find-active");
    return;
  }
  api.highlights.set("qiming-find", new Highlight(...findState.matches.map((match) => match.range)));
  const active = findState.matches[findState.index];
  if (active) api.highlights.set("qiming-find-active", new Highlight(active.range));
  else api.highlights.delete("qiming-find-active");
}

function renderFindCount() {
  if (!els.findCount) return;
  els.findCount.textContent = findState.query ? matchLabel(findState.index, findState.matches.length) : "";
}

function scrollToFindMatch() {
  const match = findState.matches[findState.index];
  if (!match) return;
  const rect = match.range.getBoundingClientRect();
  const view = els.scroll.getBoundingClientRect();
  // Jumping to a hit is reading, not following the tail: release the sticky bottom first.
  sticky = false;
  els.scroll.scrollTo({
    top: els.scroll.scrollTop + (rect.top - view.top) - view.height / 3,
    behavior: "auto",
  });
}

function runFind(keepIndex = false) {
  const query = (els.findInput?.value ?? "").trim();
  findState.query = query;
  findState.matches = query ? searchRanges(els.conversation, query) : [];
  if (!keepIndex || findState.index >= findState.matches.length) findState.index = 0;
  paintFindHighlights();
  renderFindCount();
  if (findState.matches.length) scrollToFindMatch();
}

function stepFind(delta) {
  const count = findState.matches.length;
  if (!count) return;
  findState.index = stepIndex(findState.index, delta, count);
  paintFindHighlights();
  renderFindCount();
  scrollToFindMatch();
}

let findTimer = null;

/** Typing re-runs the walk at most every 120ms; long transcripts no longer stutter per keystroke. */
function scheduleFind() {
  if (findTimer) clearTimeout(findTimer);
  findTimer = setTimeout(() => {
    findTimer = null;
    runFind();
  }, 120);
}

/** A one-line selection inside the transcript seeds the field, the way Ctrl+F behaves in browsers. */
function selectedTranscriptText() {
  const selection = window.getSelection?.();
  if (!selection || selection.isCollapsed) return "";
  const anchor = selection.anchorNode;
  if (!anchor || !els.conversation.contains(anchor)) return "";
  const text = selection.toString().trim();
  return text && !/[\r\n]/.test(text) && text.length <= 200 ? text : "";
}

function openFind() {
  if (!els.findBar) return;
  findState.open = true;
  els.findBar.hidden = false;
  const selected = selectedTranscriptText();
  if (selected) els.findInput.value = selected;
  els.findInput?.focus();
  els.findInput?.select();
  if ((els.findInput?.value ?? "").trim()) runFind();
}

function closeFind() {
  if (!els.findBar) return;
  if (findTimer) {
    clearTimeout(findTimer);
    findTimer = null;
  }
  findState = { open: false, query: "", matches: [], index: 0 };
  els.findBar.hidden = true;
  renderFindCount();
  paintFindHighlights();
}

/** Keep an open find bar in sync when the transcript changes underneath it. */
function refreshFind() {
  if (findState.open && (els.findInput?.value ?? "").trim()) runFind(true);
}

/* ---- mermaid viewer ------------------------------------------------------ */

function applyMermaidZoom() {
  const svg = els.mermaidDialogBody?.querySelector("svg");
  if (svg) svg.style.width = `${Math.round(mermaidView.width * mermaidView.scale)}px`;
  if (els.mermaidZoomLabel) els.mermaidZoomLabel.textContent = `${Math.round(mermaidView.scale * 100)}%`;
}

function openMermaidDialog(canvas) {
  const svg = canvas?.querySelector("svg");
  if (!svg || !els.mermaidDialog || !els.mermaidDialogBody) return;
  const rect = svg.getBoundingClientRect();
  const width = Math.max(240, Math.round(rect.width || 640));
  const height = Math.max(120, Math.round(rect.height || 360));
  // Serialise a clean copy with explicit dimensions: the SVG-as-image rasteriser needs them.
  const source = svg.cloneNode(true);
  source.removeAttribute("style");
  source.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  source.setAttribute("width", String(width));
  source.setAttribute("height", String(height));
  mermaidView = {
    svg: new XMLSerializer().serializeToString(source),
    width,
    height,
    scale: 1,
  };
  const view = svg.cloneNode(true);
  view.removeAttribute("style");
  view.classList.add("mermaid-dialog-svg");
  view.style.width = `${width}px`;
  view.style.height = "auto";
  els.mermaidDialogBody.replaceChildren(view);
  applyMermaidZoom();
  els.mermaidDialog.showModal();
}

function zoomMermaid(delta) {
  mermaidView.scale = clampZoom(mermaidView.scale + delta);
  applyMermaidZoom();
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadMermaidSvg() {
  if (!mermaidView.svg) return;
  downloadBlob(new Blob([mermaidView.svg], { type: "image/svg+xml;charset=utf-8" }), "qiming-diagram.svg");
}

async function downloadMermaidPng() {
  if (!mermaidView.svg) return;
  try {
    const source = mermaidView.svg;
    const image = new Image();
    const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
    await new Promise((resolve, reject) => {
      image.onload = () => resolve(undefined);
      image.onerror = () => reject(new Error("could not rasterise the diagram"));
      image.src = url;
    });
    const scale = 2;
    const width = mermaidView.width * scale;
    const height = mermaidView.height * scale;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("canvas is unavailable");
    const background = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() || "#ffffff";
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("could not encode the PNG");
    downloadBlob(blob, "qiming-diagram.png");
  } catch (error) {
    addInfo(error instanceof Error ? error.message : String(error), "error");
  }
}

els.conversation.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  const canvas = target.closest(".mermaid-canvas");
  if (canvas && canvas.querySelector("svg")) {
    openMermaidDialog(canvas);
    return;
  }
  const toggle = target.closest(".mermaid-toggle");
  if (toggle) {
    const block = toggle.closest(".mermaid-block");
    if (block) {
      const showSource = !block.classList.contains("show-source");
      block.classList.toggle("show-source", showSource);
      toggle.textContent = showSource ? t("Diagram") : t("Source");
      toggle.title = showSource ? t("Show diagram") : t("Show source");
    }
    return;
  }
  const copy = target.closest(".code-copy");
  if (copy) {
    const code =
      copy.closest(".code-block")?.querySelector("code") ??
      copy.closest(".mermaid-block")?.querySelector(".mermaid-source");
    if (code) void copyCode(copy, code.textContent ?? "");
    return;
  }
  const image = target.closest(".md-image");
  if (image instanceof HTMLImageElement) showImage(image);
});

// A model-written image path can be wrong or outside the workspace; say so instead of a broken glyph.
els.conversation.addEventListener(
  "error",
  (event) => {
    const target = event.target;
    if (!(target instanceof HTMLImageElement) || !target.classList.contains("md-image")) return;
    const label = target.alt || target.getAttribute("src") || "image";
    const fallback = el("span", "md-image-missing", `${label} — image could not be loaded`);
    fallback.title = target.getAttribute("src") ?? "";
    target.replaceWith(fallback);
  },
  true,
);

if (els.imageDialog) {
  els.imageDialogClose.addEventListener("click", () => els.imageDialog.close());
  els.imageDialog.addEventListener("click", (event) => {
    if (event.target === els.imageDialog) els.imageDialog.close();
  });
  els.imagePrev?.addEventListener("click", () => stepLightbox(-1));
  els.imageNext?.addEventListener("click", () => stepLightbox(1));
  els.imageZoomIn?.addEventListener("click", () => zoomLightbox(0.25));
  els.imageZoomOut?.addEventListener("click", () => zoomLightbox(-0.25));
  els.imageReset?.addEventListener("click", resetLightboxZoom);
  els.imageDownload?.addEventListener("click", downloadLightboxImage);
  const img = els.imageDialogImg;
  img?.addEventListener("dblclick", resetLightboxZoom);
  els.imageDialog.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      zoomLightbox(event.deltaY < 0 ? 0.25 : -0.25);
    },
    { passive: false },
  );
  img?.addEventListener("pointerdown", (event) => {
    if (lightbox.scale <= 1) return;
    event.preventDefault();
    img.setPointerCapture(event.pointerId);
    lightbox.dragging = { id: event.pointerId, x: event.clientX, y: event.clientY, ox: lightbox.x, oy: lightbox.y };
  });
  img?.addEventListener("pointermove", (event) => {
    const drag = lightbox.dragging;
    if (!drag || drag.id !== event.pointerId) return;
    lightbox.x = drag.ox + (event.clientX - drag.x);
    lightbox.y = drag.oy + (event.clientY - drag.y);
    applyLightboxZoom();
  });
  const endDrag = (event) => {
    if (lightbox.dragging?.id === event.pointerId) lightbox.dragging = null;
  };
  img?.addEventListener("pointerup", endDrag);
  img?.addEventListener("pointercancel", endDrag);
  els.imageDialog.addEventListener("close", () => {
    lightbox.dragging = null;
  });
}

if (els.findBar) {
  els.findInput?.addEventListener("input", () => scheduleFind());
  els.findInput?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      // A pending keystroke lands first; the next Enter steps to the following hit.
      if (findTimer) {
        clearTimeout(findTimer);
        findTimer = null;
        runFind();
      } else {
        stepFind(event.shiftKey ? -1 : 1);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeFind();
      els.input.focus();
    }
  });
  els.findNext?.addEventListener("click", () => stepFind(1));
  els.findPrev?.addEventListener("click", () => stepFind(-1));
  els.findClose?.addEventListener("click", () => {
    closeFind();
    els.input.focus();
  });
}

if (els.mermaidDialog) {
  els.mermaidDialogClose?.addEventListener("click", () => els.mermaidDialog.close());
  els.mermaidDialog.addEventListener("click", (event) => {
    if (event.target === els.mermaidDialog) els.mermaidDialog.close();
  });
  els.mermaidZoomIn?.addEventListener("click", () => zoomMermaid(0.25));
  els.mermaidZoomOut?.addEventListener("click", () => zoomMermaid(-0.25));
  els.mermaidDownloadSvg?.addEventListener("click", downloadMermaidSvg);
  els.mermaidDownloadPng?.addEventListener("click", () => void downloadMermaidPng());
}

/** Collapse the sidebar to a thin button-only rail; remembered across launches. */
function applySidebar(collapsed) {
  document.documentElement.dataset.sidebar = collapsed ? "collapsed" : "open";
  els.sidebarToggle?.setAttribute("aria-expanded", String(!collapsed));
  els.sidebar?.toggleAttribute("inert", collapsed);
  try {
    localStorage.setItem("qiming.sidebar", collapsed ? "collapsed" : "open");
  } catch {
    // Storage unavailable: the state still applies for this window.
  }
}

/* ---- wiring -------------------------------------------------------------- */

hydrateIcons();
loadRecentWorkspaces();
// The boot script already set data-size / data-lang from localStorage; this syncs the buttons and
// runs the translation pass before the sidecar's own settings arrive.
applyFontSize(document.documentElement.dataset.size ?? DEFAULT_FONT_SIZE);
applyLanguage(document.documentElement.dataset.lang ?? "en", false);
applySidebar(document.documentElement.dataset.sidebar === "collapsed");
els.sidebarToggle?.addEventListener("click", () => {
  applySidebar(document.documentElement.dataset.sidebar !== "collapsed");
});
els.scroll.addEventListener("scroll", onScroll, { passive: true });
if (els.scrollBottom) els.scrollBottom.addEventListener("click", scrollToLatest);
els.input.addEventListener("input", () => {
  resizeInput();
  saveDraft();
});
els.input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void send();
  }
});
els.send.addEventListener("click", () => void send());
els.stop.addEventListener("click", () => abortTurn());
els.newButton.addEventListener("click", async () => {
  try {
    await postJson("/api/new");
  } catch (error) {
    addInfo(error.message, "error");
  }
});
els.workspaceButton.addEventListener("click", (event) => {
  event.stopPropagation();
  setWorkspaceMenu(els.workspaceMenu.hidden);
});
els.workspaceCancel.addEventListener("click", () => els.workspaceDialog.close());
els.workspaceBrowse?.addEventListener("click", () =>
  void pickWorkspace({ onPicked: (path) => (els.workspaceInput.value = path) }),
);
els.workspaceForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const cwd = els.workspaceInput.value.trim();
  if (!cwd || cwd === currentWorkspace) {
    els.workspaceDialog.close();
    return;
  }
  try {
    await postJson("/api/workspace", { cwd });
    rememberWorkspace(cwd);
    els.workspaceDialog.close();
  } catch (error) {
    addInfo(error.message, "error");
  }
});
function openModelDialog() {
  els.modelInput.value = currentModel;
  els.modelDialog.showModal();
  els.modelInput.focus();
  els.modelInput.select();
}
els.modelMetaButton?.addEventListener("click", openModelDialog);
els.modelCancel.addEventListener("click", () => els.modelDialog.close());
els.modelForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const model = els.modelInput.value.trim();
  if (!model) return;
  if (model === currentModel) {
    els.modelDialog.close();
    return;
  }
  try {
    await postJson("/api/model", { model });
    els.modelDialog.close();
  } catch (error) {
    addInfo(error.message, "error");
  }
});
/**
 * The thinking-level list stays open until a pick, an outside click or Esc.
 * The menu is a child of the composer (the meta row clips its overflow), so place it above
 * the trigger on each open.
 */
function setEffortMenu(open) {
  if (!els.effortMenu || !els.effortButton) return;
  if (open) {
    const trigger = els.effortButton.getBoundingClientRect();
    const composer = els.composer.getBoundingClientRect();
    els.effortMenu.style.left = `${trigger.left - composer.left}px`;
    els.effortMenu.style.bottom = `${composer.bottom - trigger.top + 6}px`;
  }
  els.effortMenu.hidden = !open;
  els.effortButton.setAttribute("aria-expanded", String(open));
}

async function saveReasoningEffort(value) {
  if (!REASONING_EFFORTS.includes(value) || value === reasoningEffort) {
    setEffortMenu(false);
    return;
  }
  const previous = reasoningEffort;
  applyReasoningEffort(value);
  setEffortMenu(false);
  try {
    await requestJson("PUT", "/api/settings", { reasoningEffort: value });
  } catch (error) {
    applyReasoningEffort(previous);
    addInfo(error.message, "error");
  }
}

els.effortButton?.addEventListener("click", (event) => {
  event.stopPropagation();
  setEffortMenu(els.effortMenu.hidden);
});
for (const option of document.querySelectorAll(".effort-option")) {
  option.addEventListener("click", () => void saveReasoningEffort(option.dataset.effort));
}
document.addEventListener("click", (event) => {
  if (els.workspaceMenu && !els.workspaceMenu.hidden) {
    const inside =
      els.workspaceButton?.contains(event.target) || els.workspaceMenu.contains(event.target);
    if (!inside) setWorkspaceMenu(false);
  }
  if (els.effortMenu?.hidden) return;
  if (els.effortSelect?.contains(event.target) || els.effortMenu?.contains(event.target)) return;
  setEffortMenu(false);
});
els.settingsButton.addEventListener("click", () => {
  if (els.contextWindowInput) {
    els.contextWindowInput.value = currentContextWindow === null ? "" : String(currentContextWindow);
  }
  els.settingsDialog.showModal();
});
els.settingsCancel.addEventListener("click", () => els.settingsDialog.close());
els.settingsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  // Enter in the context-window field commits the value; only Done or Esc closes the dialog.
  if (document.activeElement === els.contextWindowInput) {
    els.contextWindowInput.blur();
    return;
  }
  els.settingsDialog.close();
});
for (const button of document.querySelectorAll(".seg[data-theme]")) {
  button.addEventListener("click", () => void saveTheme(button.dataset.theme));
}
for (const button of document.querySelectorAll(".accent-option")) {
  button.addEventListener("click", () => void saveAccent(button.dataset.accent));
}
if (els.fontSizeSlider) {
  // Dragging previews live; the change event commits one save when the thumb is released.
  els.fontSizeSlider.addEventListener("input", () => applyFontSize(els.fontSizeSlider.value));
  els.fontSizeSlider.addEventListener("change", () => void saveFontSize(els.fontSizeSlider.value));
}
els.fontSizeDown?.addEventListener("click", () => void saveFontSize(fontSize - 1));
els.fontSizeUp?.addEventListener("click", () => void saveFontSize(fontSize + 1));
for (const button of document.querySelectorAll(".seg[data-language]")) {
  button.addEventListener("click", () => void saveLanguage(button.dataset.language));
}
if (els.contextWindowInput) {
  els.contextWindowInput.addEventListener("change", async () => {
    const raw = els.contextWindowInput.value.trim().replace(/[,_\s]/g, "");
    const value = raw === "" ? null : Number(raw);
    if (value !== null && (!Number.isFinite(value) || !Number.isInteger(value) || value <= 0)) {
      addInfo(t("Context window must be a positive whole number of tokens"), "error");
      els.contextWindowInput.value = currentContextWindow === null ? "" : String(currentContextWindow);
      return;
    }
    try {
      await requestJson("PUT", "/api/settings", { contextWindow: value });
    } catch (error) {
      addInfo(error.message, "error");
      els.contextWindowInput.value = currentContextWindow === null ? "" : String(currentContextWindow);
    }
  });
}
els.retry.addEventListener("click", () => void init());
els.confirmCancel.addEventListener("click", () => {
  pendingDelete = null;
  els.confirmDialog.close();
});
els.confirmDialog.addEventListener("close", () => {
  pendingDelete = null;
});
els.confirmForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const item = pendingDelete;
  pendingDelete = null;
  els.confirmDialog.close();
  if (!item) return;
  try {
    await requestJson("DELETE", "/api/session", { id: item.id });
  } catch (error) {
    addInfo(error.message, "error");
  }
  void refreshSessions();
});
if (els.attachButton && els.fileInput) {
  els.attachButton.addEventListener("click", () => els.fileInput.click());
  els.fileInput.addEventListener("change", () => {
    const files = [...(els.fileInput.files ?? [])];
    els.fileInput.value = "";
    void addAttachments(files);
  });
}
els.input.addEventListener("paste", (event) => {
  const files = [...(event.clipboardData?.files ?? [])].filter((file) => file.type.startsWith("image/"));
  if (!files.length) return;
  event.preventDefault();
  void addAttachments(files);
});
if (els.sessionFilter) {
  els.sessionFilter.addEventListener("input", () => {
    sessionQuery = els.sessionFilter.value;
    renderSessions();
  });
  els.sessionFilter.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !els.sessionFilter.value) return;
    event.stopPropagation();
    els.sessionFilter.value = "";
    sessionQuery = "";
    renderSessions();
  });
}
els.sessions.addEventListener("scroll", hideSessionHover, { passive: true });
if (els.composer) {
  els.composer.addEventListener("dragover", (event) => {
    if (!event.dataTransfer?.types?.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    els.composer.classList.add("drag-over");
  });
  els.composer.addEventListener("dragleave", (event) => {
    if (event.relatedTarget instanceof Node && els.composer.contains(event.relatedTarget)) return;
    els.composer.classList.remove("drag-over");
  });
  els.composer.addEventListener("drop", (event) => {
    const files = [...(event.dataTransfer?.files ?? [])];
    els.composer.classList.remove("drag-over");
    if (!files.length) return;
    event.preventDefault();
    void addAttachments(files);
  });
}
document.addEventListener("keydown", (event) => {
  if (els.imageDialog?.open) {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      stepLightbox(event.key === "ArrowRight" ? 1 : -1);
      return;
    }
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      zoomLightbox(0.25);
      return;
    }
    if (event.key === "-") {
      event.preventDefault();
      zoomLightbox(-0.25);
      return;
    }
    if (event.key === "0") {
      event.preventDefault();
      resetLightboxZoom();
      return;
    }
  }
  // Application shortcuts only fire outside a modal dialog, so typing into one never navigates.
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && !document.querySelector("dialog[open]")) {
    switch (event.key.toLowerCase()) {
      case "n":
        event.preventDefault();
        els.newButton.click();
        return;
      case "l":
        event.preventDefault();
        els.input.focus();
        return;
      case "k":
        event.preventDefault();
        openModelDialog();
        return;
      case "f":
        event.preventDefault();
        openFind();
        return;
      default:
        break;
    }
  }
  if (event.key !== "Escape") return;
  if (els.workspaceMenu && !els.workspaceMenu.hidden) {
    event.preventDefault();
    setWorkspaceMenu(false);
    els.workspaceButton?.focus();
    return;
  }
  if (els.effortMenu && !els.effortMenu.hidden) {
    event.preventDefault();
    setEffortMenu(false);
    els.effortButton?.focus();
    return;
  }
  if (findState.open) {
    closeFind();
    els.input.focus();
    return;
  }
  if (!running || document.querySelector("dialog[open]")) return;
  event.preventDefault();
  abortTurn();
});
for (const button of document.querySelectorAll(".example")) {
  button.addEventListener("click", () => {
    els.input.value = button.dataset.prompt ?? "";
    resizeInput();
    els.input.focus();
  });
}

const HINT_READY = '<kbd>Enter</kbd> send · <kbd>Shift+Enter</kbd> newline';
let offlineTimer = null;

/** The status-bar hint tracks the state: offline, running (Esc stops) or idle shortcuts. */
function renderHint() {
  els.statusHint.innerHTML = offline
    ? t("Sidecar offline · retrying")
    : running
      ? queued.length
        ? tHtml("hint-queued", `<kbd>Esc</kbd> stop · ${queued.length} queued`).replace("{n}", String(queued.length))
        : tHtml("hint-stop", "<kbd>Esc</kbd> stop the turn")
      : tHtml("status-hint", HINT_READY);
}

function showOffline(value) {
  if (offlineTimer) {
    clearTimeout(offlineTimer);
    offlineTimer = null;
  }
  offline = value;
  els.offline.hidden = !offline;
  renderHint();
  if (!offline) flushQueue();
}

function connect() {
  if (eventSource) eventSource.close();
  const events = new EventSource("/api/events");
  eventSource = events;
  events.addEventListener("state", (message) => applyState(JSON.parse(message.data)));
  events.addEventListener("agent", (message) => handleEvent(JSON.parse(message.data)));
  events.onopen = () => showOffline(false);
  events.onerror = () => {
    resync = true;
    // A reconnect often succeeds within a tick; only call it offline when the sidecar stays away.
    if (offlineTimer) return;
    offlineTimer = setTimeout(() => {
      offlineTimer = null;
      showOffline(true);
    }, 1500);
  };
}

async function init() {
  try {
    const response = await fetch("/api/state");
    if (!response.ok) throw new Error(`state ${response.status}`);
    applyState(await response.json());
    showOffline(false);
  } catch {
    showOffline(true);
    return;
  }
  connect();
  void loadSettings();
  void refreshSessions();
  els.input.focus();
}

void init();

