import { markdown } from "./markdown.js";
import { stripContext, toolExitCode } from "./transcript.js";

const els = {
  conversation: document.getElementById("conversation"),
  scroll: document.getElementById("scroll"),
  empty: document.getElementById("empty"),
  input: document.getElementById("input"),
  send: document.getElementById("send-button"),
  stop: document.getElementById("stop-button"),
  where: document.getElementById("where"),
  version: document.getElementById("version"),
  modelButton: document.getElementById("model-button"),
  newButton: document.getElementById("new-button"),
  statusModel: document.getElementById("status-model"),
  statusContext: document.getElementById("status-context"),
  statusSession: document.getElementById("status-session"),
  statusHint: document.getElementById("status-hint"),
  offline: document.getElementById("offline"),
  retry: document.getElementById("retry"),
  modelDialog: document.getElementById("model-dialog"),
  modelForm: document.getElementById("model-form"),
  modelInput: document.getElementById("model-input"),
  modelCancel: document.getElementById("model-cancel"),
  workspaceButton: document.getElementById("workspace-button"),
  workspaceDialog: document.getElementById("workspace-dialog"),
  workspaceForm: document.getElementById("workspace-form"),
  workspaceInput: document.getElementById("workspace-input"),
  workspaceCancel: document.getElementById("workspace-cancel"),
  sessions: document.getElementById("sessions"),
  settingsButton: document.getElementById("settings-button"),
  settingsDialog: document.getElementById("settings-dialog"),
  settingsForm: document.getElementById("settings-form"),
  settingsCancel: document.getElementById("settings-cancel"),
  factModel: document.getElementById("fact-model"),
  factProvider: document.getElementById("fact-provider"),
  factWorkspace: document.getElementById("fact-workspace"),
  factSession: document.getElementById("fact-session"),
  factVersion: document.getElementById("fact-version"),
  imageDialog: document.getElementById("image-dialog"),
  imageDialogImg: document.getElementById("image-dialog-img"),
  imageDialogClose: document.getElementById("image-dialog-close"),
};

let sessionId = null;
let running = false;
let currentModel = "";
let currentWorkspace = "";
let streaming = null;
let currentTool = null;
let resync = false;
let eventSource = null;
let sessionList = [];
let theme = "light";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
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

function formatDuration(ms) {
  if (ms === null || ms === undefined) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

/* ---- theme and sessions --------------------------------------------------- */

function applyTheme(value) {
  theme = value === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = theme;
  for (const button of document.querySelectorAll(".seg")) {
    button.classList.toggle("active", button.dataset.theme === theme);
  }
}

async function loadSettings() {
  try {
    const response = await fetch("/api/settings");
    if (!response.ok) return;
    const data = await response.json();
    applyTheme(data.theme);
  } catch {
    // Sidecar not up yet; the default theme stays.
  }
}

async function saveTheme(value) {
  applyTheme(value);
  try {
    await fetch("/api/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ theme: value }),
    });
  } catch {
    addInfo("could not save the theme", "error");
  }
}

function formatWhen(ms) {
  const diff = Math.max(0, Date.now() - ms);
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)}h ago`;
  return `${Math.round(diff / 86_400_000)}d ago`;
}

function renderSessions() {
  els.sessions.replaceChildren();
  if (!sessionList.length) {
    els.sessions.append(el("div", "session-empty", "no sessions in this workspace"));
    return;
  }
  for (const item of sessionList) {
    const button = el("button", "session");
    button.classList.toggle("active", item.id === sessionId);
    button.title = item.id;
    button.append(el("span", "session-title", item.title || "untitled session"));
    button.append(el("span", "session-meta", formatWhen(item.createdMs)));
    button.addEventListener("click", () => void switchSession(item.id));
    els.sessions.append(button);
  }
}

async function refreshSessions() {
  try {
    const response = await fetch("/api/sessions");
    if (!response.ok) return;
    const data = await response.json();
    sessionList = data.sessions ?? [];
    renderSessions();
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

/* ---- conversation blocks ------------------------------------------------- */

function nearBottom() {
  const node = els.scroll;
  return node.scrollHeight - node.scrollTop - node.clientHeight < 140;
}

function scrollToBottom(force) {
  if (force || nearBottom()) els.scroll.scrollTop = els.scroll.scrollHeight;
}

function addUser(text, images = []) {
  const root = el("div", "msg user");
  const who = el("div", "who", "you");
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
  els.conversation.append(root);
  els.empty.hidden = true;
  scrollToBottom(false);
  return root;
}

function addAssistant(text = "", reasoning = "") {
  const root = el("div", "msg assistant");
  const details = el("details", "reasoning");
  const reasoningNode = document.createTextNode(reasoning);
  details.append(el("summary", "", "thinking"), reasoningNode);
  details.hidden = !reasoning;
  const body = el("div", "body");
  body.innerHTML = markdown(text);
  root.append(el("div", "who", "qiming"), details, body);
  els.conversation.append(root);
  els.empty.hidden = true;
  scrollToBottom(false);
  return { root, details, reasoningNode, body, text, reasoning, caret: null };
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

function addTool(name, command) {
  const root = el("div", "tool running");
  const head = el("button", "tool-head");
  const dot = el("span", "dot");
  const label = el("span", "tool-name", name);
  const meta = el("span", "meta", "running");
  const chev = el("span", "chev", "▾");
  head.append(dot, label, meta, el("span", "spacer"), chev);

  const cmd = el("div", "tool-command");
  cmd.append(el("span", "prompt", "$ "), document.createTextNode(command || ""));
  const pre = el("pre");
  root.append(head);
  if (command) root.append(cmd);
  root.append(pre);
  els.conversation.append(root);
  els.empty.hidden = true;

  let expanded = false;
  head.addEventListener("click", () => {
    expanded = !expanded;
    root.classList.toggle("open", expanded);
    chev.textContent = expanded ? "▴" : "▾";
  });

  return {
    root,
    pre,
    setOutput(output) {
      pre.textContent = output.replace(/\n+$/, "");
    },
    addOutput(chunk) {
      pre.textContent += chunk;
      pre.scrollTop = pre.scrollHeight;
      scrollToBottom(false);
    },
    done(exitCode, duration) {
      root.classList.remove("running");
      root.classList.add(exitCode === 0 ? "done" : "failed");
      meta.textContent =
        duration === null || duration === undefined
          ? `exit ${exitCode === null ? "none" : exitCode}`
          : `${formatDuration(duration)} · exit ${exitCode === null ? "none" : exitCode}`;
      scrollToBottom(false);
    },
  };
}

function addInfo(text, kind = "") {
  const root = el("div", `info ${kind}`.trim(), text);
  els.conversation.append(root);
  scrollToBottom(false);
  return root;
}

function clearConversation() {
  els.conversation.replaceChildren();
  streaming = null;
  currentTool = null;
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
      addUser(text, images);
    } else if (message.role === "assistant") {
      if ((message.reasoning ?? "") || (message.content ?? "").trim()) {
        addAssistant(message.content ?? "", message.reasoning ?? "");
      }
      for (const call of message.toolCalls ?? []) {
        let command = "";
        try {
          command = JSON.parse(call.arguments || "{}").command ?? "";
        } catch {
          command = call.arguments ?? "";
        }
        pending.set(call.id, addTool(call.name, command));
      }
    } else if (message.role === "tool") {
      // A tool result in the transcript ends with an exit note; that is what colours the card.
      const exitCode = toolExitCode(message.content);
      const card = pending.get(message.toolCallId);
      if (card) {
        card.setOutput(message.content);
        card.done(exitCode, null);
        pending.delete(message.toolCallId);
      } else {
        const fallback = addTool("tool", "");
        fallback.setOutput(message.content);
        fallback.done(exitCode, null);
      }
    }
  }
  els.empty.hidden = messages.length > 0;
  scrollToBottom(true);
}


function applyState(state) {
  running = Boolean(state.busy);
  currentModel = state.model;
  currentWorkspace = state.cwd;
  els.where.textContent = `${state.cwd} · session ${state.sessionId}`;
  els.version.textContent = `v${state.version}`;
  els.modelButton.textContent = state.model;
  els.statusModel.textContent = `${state.model} · ${state.provider}`;
  els.statusContext.textContent = `${formatTokens(state.contextTokens)} ctx`;
  const cost = formatUsd(state.costUsd);
  const turn = state.turn ? `turn ${state.turn}` : "";
  els.statusSession.textContent = [turn, cost].filter(Boolean).join(" · ");
  els.stop.hidden = !running;
  els.send.disabled = running || !els.input.value.trim();

  const changed = state.sessionId !== sessionId;
  sessionId = state.sessionId;
  updateFacts(state);
  if (changed) {
    renderSessions();
    void refreshSessions();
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
}

let streamTimer = null;
function scheduleStreamRender(block) {
  if (streamTimer) return;
  streamTimer = setTimeout(() => {
    streamTimer = null;
    if (!block.root.isConnected) return;
    block.body.innerHTML = markdown(block.text);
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
      els.stop.hidden = false;
      els.send.disabled = true;
      break;
    }
    case "text-delta": {
      if (!streaming) streaming = addAssistant();
      streaming.text += event.delta;
      scheduleStreamRender(streaming);
      break;
    }
    case "reasoning-delta": {
      if (!streaming) streaming = addAssistant();
      streaming.reasoning += event.delta;
      streaming.details.hidden = false;
      scheduleReasoningRender(streaming);
      break;
    }
    case "tool-start": {
      if (streaming) {
        streaming.reasoningNode.textContent = streaming.reasoning;
        setCaret(streaming, false);
        streaming = null;
      }
      const command = typeof event.args?.command === "string" ? event.args.command : "";
      currentTool = addTool(event.name, command);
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
      els.stop.hidden = true;
      els.send.disabled = !els.input.value.trim();
      if (streaming) {
        streaming.body.innerHTML = markdown(streaming.text);
        streaming.reasoningNode.textContent = streaming.reasoning;
        setCaret(streaming, false);
        streaming = null;
      }
      // The agent emits an `error` event before this one; only the abort needs a line here.
      if (event.status === "aborted") addInfo("turn stopped");
      void refreshSessions();
      break;
    }
    case "error":
      addInfo(event.message, "error");
      break;
    default:
      break;
  }
}

/* ---- requests ------------------------------------------------------------ */

async function postJson(path, body) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `request failed (${response.status})`);
  return data;
}

async function send() {
  const text = els.input.value.trim();
  if (!text || running) return;
  els.input.value = "";
  resizeInput();
  addUser(text);
  scrollToBottom(true);
  els.send.disabled = true;
  try {
    await postJson("/api/message", { text });
  } catch (error) {
    addInfo(error.message, "error");
    if (error instanceof TypeError) showOffline(true);
    els.send.disabled = false;
  }
}

function resizeInput() {
  els.input.style.height = "auto";
  els.input.style.height = `${Math.min(180, els.input.scrollHeight)}px`;
  els.send.disabled = running || !els.input.value.trim();
}

/* ---- code blocks and images ---------------------------------------------- */

async function copyCode(button, text) {
  let copied = true;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    copied = false;
  }
  button.textContent = copied ? "copied" : "copy failed";
  setTimeout(() => {
    button.textContent = "copy";
  }, 1400);
}

function showImage(src, alt) {
  if (!src || !els.imageDialog) return;
  els.imageDialogImg.src = src;
  els.imageDialogImg.alt = alt || "";
  els.imageDialog.showModal();
}

els.conversation.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  const copy = target.closest(".code-copy");
  if (copy) {
    const code = copy.closest(".code-block")?.querySelector("code");
    if (code) void copyCode(copy, code.textContent ?? "");
    return;
  }
  const image = target.closest(".md-image");
  if (image instanceof HTMLImageElement) showImage(image.currentSrc || image.src, image.alt);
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
}

/* ---- wiring -------------------------------------------------------------- */

els.input.addEventListener("input", resizeInput);
els.input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void send();
  }
});
els.send.addEventListener("click", () => void send());
els.stop.addEventListener("click", () => void postJson("/api/abort").catch(() => undefined));
els.newButton.addEventListener("click", async () => {
  try {
    await postJson("/api/new");
  } catch (error) {
    addInfo(error.message, "error");
  }
});
els.workspaceButton.addEventListener("click", () => {
  els.workspaceInput.value = currentWorkspace;
  els.workspaceDialog.showModal();
  els.workspaceInput.focus();
  els.workspaceInput.select();
});
els.workspaceCancel.addEventListener("click", () => els.workspaceDialog.close());
els.workspaceForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const cwd = els.workspaceInput.value.trim();
  if (!cwd || cwd === currentWorkspace) {
    els.workspaceDialog.close();
    return;
  }
  try {
    await postJson("/api/workspace", { cwd });
    els.workspaceDialog.close();
  } catch (error) {
    addInfo(error.message, "error");
  }
});
els.modelButton.addEventListener("click", () => {
  els.modelInput.value = currentModel;
  els.modelDialog.showModal();
  els.modelInput.focus();
  els.modelInput.select();
});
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
els.settingsButton.addEventListener("click", () => els.settingsDialog.showModal());
els.settingsCancel.addEventListener("click", () => els.settingsDialog.close());
els.settingsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  els.settingsDialog.close();
});
for (const button of document.querySelectorAll(".seg")) {
  button.addEventListener("click", () => void saveTheme(button.dataset.theme));
}
els.retry.addEventListener("click", () => void init());
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !running || document.querySelector("dialog[open]")) return;
  event.preventDefault();
  void postJson("/api/abort").catch(() => undefined);
});
for (const button of document.querySelectorAll(".example")) {
  button.addEventListener("click", () => {
    els.input.value = button.dataset.prompt ?? "";
    resizeInput();
    els.input.focus();
  });
}

let offlineTimer = null;
function showOffline(offline) {
  if (offlineTimer) {
    clearTimeout(offlineTimer);
    offlineTimer = null;
  }
  els.offline.hidden = !offline;
  els.statusHint.textContent = offline ? "sidecar offline · retrying" : "enter send · shift+enter newline";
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

