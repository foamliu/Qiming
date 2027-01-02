/**
 * Interface language. English is the source text in the markup, so switching back is simply
 * restoring the original; the Chinese table maps those exact phrases (and the keys dynamic code
 * passes through t()) to 简体中文. Settings -> Language picks the table.
 */

export const PHRASES = {
  zh: {
    // sidebar and top bar
    "Start a new session (Ctrl+N)": "新建会话 (Ctrl+N)",
    "New session": "新建会话",
    "Sessions": "会话",
    "Filter sessions": "筛选会话",
    "Settings": "设置",
    "Toggle sidebar": "收起或展开侧栏",
    "Change workspace": "切换工作目录",
    "Workspace": "工作目录",
    "Change model (Ctrl+K)": "切换模型 (Ctrl+K)",
    "Model": "模型",
    "Export conversation as Markdown": "导出对话为 Markdown",
    "Sidecar offline. Retrying…": "Sidecar 离线，正在重试…",
    "Retry now": "立即重试",
    // transcript chrome
    "Find in conversation": "在对话中查找",
    "Previous match (Shift+Enter)": "上一个匹配 (Shift+Enter)",
    "Previous match": "上一个匹配",
    "Next match (Enter)": "下一个匹配 (Enter)",
    "Next match": "下一个匹配",
    "Close search": "关闭查找",
    "Close (Esc)": "关闭 (Esc)",
    "Close": "关闭",
    "Conversation": "对话",
    "Scroll to the latest": "回到最新",
    "Ask Qiming to change something, fix a bug, or explain the code…": "让 Qiming 改点什么、修个 bug，或解释这段代码…",
    "Stop the turn (Esc)": "停止本轮 (Esc)",
    "Stop the turn": "停止本轮",
    "Send (Enter)": "发送 (Enter)",
    "Send": "发送",
    "Attach images": "添加图片",
    // thinking level chip
    "Thinking level": "思考强度",
    "Low": "低",
    "Medium": "中",
    "High": "高",
    // the two composite paragraphs of the empty state come in through data-i18n-html
    "empty-lede":
      "Qiming 把 shell 交给模型，让它自己决定怎么做。终端里可以读 <code>/context</code> 的 transcript；" +
      "在这里，直接说你想做什么就行。",
    "empty-hint": "也可以粘贴图片、把文件拖到输入框，或按 <kbd>Ctrl+F</kbd> 查找对话。",
    "status-hint": "<kbd>Enter</kbd> 发送 · <kbd>Shift+Enter</kbd> 换行",
    // dialogs
    "Starts a new session in this directory. The agent's bash tool runs here.":
      "在该目录开始一个新会话，agent 的 bash 工具会在这里运行。",
    "Used for the next turn in this session.": "用于本会话的下一轮。",
    "Cancel": "取消",
    "Open": "打开",
    "Browse…": "浏览…",
    "Choose a folder…": "选择文件夹…",
    "Save": "保存",
    "Desktop preferences for this window. Changes apply as you make them.": "此窗口的桌面偏好，改动即时生效。",
    "Theme": "主题",
    "Follow the system colour scheme, or pin light or dark.": "跟随系统配色，或固定浅色 / 深色。",
    "Light": "浅色",
    "Dark": "深色",
    "Accent color": "强调色",
    "Tint buttons, links, and highlights across the app.": "给按钮、链接和高亮上色。",
    "Cyan": "青色",
    "Violet": "紫色",
    "Pink": "粉色",
    "Ember": "橙红",
    "Graphite": "石墨",
    "Font size": "字号",
    "Body text size in pixels.": "正文文字的字号（像素）。",
    "Decrease font size": "减小字号",
    "Increase font size": "增大字号",
    "Language": "界面语言",
    "The language of the interface.": "界面显示的语言。",
    "Context window": "上下文窗口",
    "Tokens the transcript's status line counts against. Leave empty to use qiming.json.":
      "transcript 状态行按此计数，留空则用 qiming.json。",
    "Context window in tokens": "上下文窗口（token）",
    "This session": "本次会话",
    "Provider": "Provider",
    "Session": "会话",
    "Version": "版本",
    "Changes save automatically": "改动自动保存",
    "Done": "完成",
    "Delete session": "删除会话",
    "This removes the session's transcript and logs from disk.": "会从磁盘删除该会话的 transcript 和日志。",
    "Delete": "删除",
    // image and diagram viewers
    "Previous image": "上一张图片",
    "Next image": "下一张图片",
    "Zoom out (-)": "缩小 (-)",
    "Zoom out": "缩小",
    "Zoom in (+)": "放大 (+)",
    "Zoom in": "放大",
    "Reset zoom (0)": "重置缩放 (0)",
    "Reset zoom": "重置缩放",
    "Download image": "下载图片",
    "Diagram": "图表",
    "Source": "源码",
    "Show diagram": "查看图表",
    "Show source": "查看源码",
    "Mermaid could not render this diagram: {reason}": "Mermaid 无法渲染这张图表：{reason}",
    "Download SVG": "下载 SVG",
    "Download PNG": "下载 PNG",
    // strings the page builds while it runs
    "Untitled session": "未命名会话",
    "Just now": "刚刚",
    "No sessions in this workspace": "这个工作目录还没有会话",
    "No matching sessions": "没有匹配的会话",
    "Running": "运行中",
    "Rename": "重命名",
    "Rename session": "重命名会话",
    "Copy": "复制",
    "Copy message": "复制消息",
    "Copy code": "复制代码",
    "Copy output": "复制输出",
    "Copy command": "复制命令",
    "Copy error": "复制错误",
    "Copied": "已复制",
    "Copy failed": "复制失败",
    "Retry": "重试",
    "Retry the last message": "重试上一条消息",
    "Remove image": "移除图片",
    "Queued": "已排队",
    "Queued · sends after this turn finishes": "已排队 · 本轮结束后发送",
    "Remove from queue": "移出队列",
    "Queued messages cleared": "已清空排队消息",
    "Turn stopped": "已停止本轮",
    "Turns": "轮次",
    "turns": "轮",
    "Tokens": "Token",
    "Cost": "费用",
    "Updated": "更新时间",
    "you": "你",
    "Thinking": "思考中",
    "Context window must be a positive whole number of tokens": "上下文窗口必须是正整数个 token",
    'Delete "{name}"? Its transcript and logs are removed from disk.':
      "删除“{name}”？它的 transcript 和日志会从磁盘移除。",
    "Sidecar offline · retrying": "Sidecar 离线，正在重试",
    "hint-stop": "<kbd>Esc</kbd> 停止本轮",
    "hint-queued": "<kbd>Esc</kbd> 停止 · 排队 {n}",
    "Could not save the theme": "保存主题失败",
    "Could not save the accent": "保存强调色失败",
    "Could not save the font size": "保存字号失败",
    "Could not save the language": "保存界面语言失败",
  },
};

let language = "en";

export function currentLanguage() {
  return language;
}

export function setLanguage(next) {
  language = next === "zh" ? "zh" : "en";
  if (typeof document !== "undefined") {
    document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
    document.documentElement.dataset.lang = language;
  }
  return language;
}

/** English is the source text; only Chinese needs a lookup. */
export function t(text) {
  if (language !== "zh") return text;
  return PHRASES.zh[text] ?? text;
}

/** For strings the page injects as HTML (the shortcut hints carry <kbd> tags). */
export function tHtml(key, fallback) {
  if (language !== "zh") return fallback;
  return PHRASES.zh[key] ?? fallback;
}

const textOriginals = new WeakMap();
const attrOriginals = new WeakMap();
const htmlOriginals = new WeakMap();
const ATTRS = ["title", "placeholder", "aria-label"];

/** Translate the static markup in place, remembering the English so a switch back restores it. */
export function translateDocument(root = document) {
  const zh = language === "zh";
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      const parent = node.parentElement?.tagName;
      return parent === "SCRIPT" || parent === "STYLE" ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!textOriginals.has(node)) textOriginals.set(node, node.nodeValue);
    const original = textOriginals.get(node);
    const key = original.trim();
    const translated = zh ? PHRASES.zh[key] : undefined;
    node.nodeValue = translated ? original.replace(key, translated) : original;
  }
  for (const element of root.querySelectorAll("[title], [placeholder], [aria-label]")) {
    let store = attrOriginals.get(element);
    if (!store) {
      store = {};
      attrOriginals.set(element, store);
    }
    for (const name of ATTRS) {
      const value = element.getAttribute(name);
      if (value === null) continue;
      if (!(name in store)) store[name] = value;
      const original = store[name];
      const translated = zh ? PHRASES.zh[original] : undefined;
      element.setAttribute(name, translated ?? original);
    }
  }
  for (const element of root.querySelectorAll("[data-i18n-html]")) {
    if (!htmlOriginals.has(element)) htmlOriginals.set(element, element.innerHTML);
    const original = htmlOriginals.get(element);
    const key = element.dataset.i18nHtml ?? "";
    const translated = zh ? PHRASES.zh[key] : undefined;
    element.innerHTML = translated ?? original;
  }
}
