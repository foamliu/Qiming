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

function escapeHtml(text) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function stripContext(text) {
  return text.replace(/^<context>[\s\S]*?<\/context>\n\n/, "");
}

function userText(message) {
  if (typeof message.content === "string") return stripContext(message.content);
  return message.content.map((part) => (part.type === "text" ? part.text : "[image]")).join("\n");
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

/* ---- markdown ------------------------------------------------------------ */

function inlineHtml(text) {
  let out = escapeHtml(text);
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
  return out;
}

function markdown(text) {
  const lines = text.split("\n");
  const out = [];
  let fence = null;
  let list = null;
  let paragraph = [];

  const flushParagraph = () => {
    if (paragraph.length) {
      out.push(`<p>${paragraph.map(inlineHtml).join("<br>")}</p>`);
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list) {
      out.push(`<${list.tag}>${list.items.map((item) => `<li>${inlineHtml(item)}</li>`).join("")}</${list.tag}>`);
      list = null;
    }
  };

  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) {
      flushParagraph();
      flushList();
      if (fence) {
        out.push(`<pre><code>${escapeHtml(fence.join("\n"))}</code></pre>`);
        fence = null;
      } else {
        fence = [];
      }
      continue;
    }
    if (fence) {
      fence.push(line);
      continue;
    }
    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      const level = Math.min(4, heading[1].length + 1);
      out.push(`<h${level}>${inlineHtml(heading[2])}</h${level}>`);
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      flushParagraph();
      flushList();
      out.push(`<blockquote>${inlineHtml(line.replace(/^\s*>\s?/, ""))}</blockquote>`);
      continue;
    }
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    const ordered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (bullet || ordered) {
      flushParagraph();
      const tag = bullet ? "ul" : "ol";
      if (!list || list.tag !== tag) {
        flushList();
        list = { tag, items: [] };
      }
      list.items.push((bullet ?? ordered)[1]);
      continue;
    }
    flushList();
    paragraph.push(line);
  }
  if (fence) out.push(`<pre><code>${escapeHtml(fence.join("\n"))}</code></pre>`);
  flushParagraph();
  flushList();
  return out.join("\n");
}

/* ---- conversation blocks ------------------------------------------------- */

function nearBottom() {
  const node = els.scroll;
  return node.scrollHeight - node.scrollTop - node.clientHeight < 140;
}

function scrollToBottom(force) {
  if (force || nearBottom()) els.scroll.scrollTop = els.scroll.scrollHeight;
}

function addUser(text) {
  const root = el("div", "msg user");
  const who = el("div", "who", "you");
  const bubble = el("div", "bubble", text);
  root.append(who, bubble);
  els.conversation.append(root);
  els.empty.hidden = true;
  scrollToBottom(false);
  return root;
}

function addAssistant(text = "", reasoning = "") {
  const root = el("div", "msg assistant");
  const details = el("details", "reasoning");
  details.append(el("summary", "", "thinking"));
  if (reasoning) details.append(document.createTextNode(reasoning));
  details.hidden = !reasoning;
  const body = el("div", "body");
  body.innerHTML = markdown(text);
  root.append(el("div", "who", "qiming"), details, body);
  els.conversation.append(root);
  els.empty.hidden = true;
  scrollToBottom(false);
  return { root, details, body, text, reasoning, caret: null };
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
      const text = userText(message);
      if (!text.trim() || text.startsWith("[harness]")) continue;
      addUser(text);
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
      // A tool result in the transcript ends with `[exit N]`; that is what colours the card.
      const exitCode = Number(/\[exit (\d+)\]\s*$/.exec(message.content ?? "")?.[1] ?? 0);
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
  // or after an SSE reconnect where events may have been missed.
  const emptyPage = els.conversation.childElementCount === 0 && state.messages.length > 0;
  if (changed || emptyPage || resync) {
    resync = false;
    renderMessages(state.messages);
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
      streaming.details.replaceChildren(el("summary", "", "thinking"));
      streaming.details.append(document.createTextNode(streaming.reasoning));
      scrollToBottom(false);
      break;
    }
    case "tool-start": {
      if (streaming) {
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
        setCaret(streaming, false);
        streaming = null;
      }
      if (event.status === "error") addInfo(event.text, "error");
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
  if (event.key !== "Escape" || !running || els.modelDialog.open || els.workspaceDialog.open) return;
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

function showOffline(offline) {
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
    showOffline(true);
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

