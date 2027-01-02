# Qiming 桌面端

**简体中文** · [English](README.md)

<p align="center">
  <img src="screenshot.png" alt="Qiming 桌面窗口" width="820">
</p>

一个 Tauri 窗口，里面运行的是和 CLI 同一个 agent：本地 sidecar（Bun，HTTP + SSE）持有会话，webview
是纯 HTML/CSS/JS，没有构建步骤。左侧栏列出当前工作区的会话（搜索、重命名、删除、折叠），右侧是对话
（流式输出、思考轨迹、工具运行、图片附件、排队消息、Retry、Mermaid 图表、会话内查找），
**settings** 里有主题（浅色 / 深色）、强调色、字号（12–20 整数像素，默认 14）、界面语言（English / 简体中文）与上下文窗口。

快捷键：`Ctrl+N` 新会话、`Ctrl+K` 换模型、`Ctrl+L` 聚焦输入框、`Ctrl+F` 会话内查找、`Enter` 发送、
`Shift+Enter` 换行、`Esc` 停止本轮（或关闭当前弹窗）。图片灯箱里 `←`/`→` 切换图片，`+`/`-`/`0` 缩放与
复位；查找栏里 `Enter` 与 `Shift+Enter` 在命中之间跳转。查找只统计当前看得见的文字，折叠的工具输出和
未展开的图表源码会跳过，展开后才计入；选中的一行会自动填进查找框。工具行 hover 可复制命令，工具输出
有自己的复制按钮，错误卡片提供 Copy error。

## 运行

```bash
cd apps/desktop
bun run dev:app      # 原生桌面窗口（tauri dev，自己会起 sidecar）
bun run build:app    # debug 构建：src-tauri/target/debug/qiming-desktop.exe
bun run build        # release + 安装包（nsis/msi、deb/rpm/appimage、dmg）

bun run dev          # 只起 sidecar 的浏览器预览：http://127.0.0.1:3210
bun run start        # 浏览器预览 + 系统默认浏览器
```

窗口发现端口没开就自己起 sidecar，已经在跑就直接复用，退出时只关自己起的那个。日志在
`%TEMP%\qiming-sidecar.log`（其它系统是 `$TMPDIR/qiming-sidecar.log`）。

## 构建

```bash
bun run build:assets   # CLI bundle + sidecar 二进制 + webview 资源
```

原生构建需要 Rust 1.92+。sidecar 是编译后的 Bun 程序（约 118 MB）；webview 开发时拷到它旁边，打包时进
`resources/webview`。

## 目录

```
webview/   静态 HTML/CSS/JS（无构建步骤）：app.js 组合 markdown.js、icons.js、tools.js、
           thinking.js、i18n.js、scroll.js、queue.js、gallery.js、transcript.js、
           search.js、mermaid-view.js；fonts/ 是随包附带的 Inter 与 Geist Mono；
           vendor/mermaid.min.js 只在出现 mermaid 围栏时按需加载
sidecar/   Bun HTTP + SSE 服务，持有 agent（@qiming/core）
src-tauri/ Rust 外壳：按需启动 sidecar、开窗口
```

`src-tauri/binaries/`（带 triple 后缀的 sidecar，以及 `cargo run` 用的普通名字）和 `src-tauri/resources/`
都由 `build:assets` 生成。

## 工作区、会话与设置

- **会话**：左侧栏列出当前工作区记录过的所有会话（按时间倒序，标题取第一条用户消息或自定义名称），
  点一下即可切换。悬停一行可重命名或删除，搜索框可过滤列表，顶栏可折叠侧栏。删除不可恢复，且不能删除
  当前打开的会话。
- **workspace** 是输入框下方工具行末尾的文件夹按钮，显示目录名（悬停看完整路径）；点开是最近打开过的
  文件夹列表（当前目录带勾），底部“打开文件夹…”会弹出系统原生的“打开文件夹”对话框，在你选中的文件夹
  里开一个新会话（浏览器预览则回到手动输入路径；对话框里的“浏览…”按钮可再次打开选择器）；
  **model**（思考强度左边的芯片）改本次会话下一轮用的模型（不会写回
  `qiming.json`）；**思考强度**（脑形按钮）可选 `low`（默认）、`medium`、`high`，通过
  `reasoning_effort` 传给 provider；**new session** 保持工作区不变再开一个会话。
- **settings**：主题（`light` / `dark`）、强调色（默认 `cyan`，另有 `violet`、`pink`、
  `ember`、`graphite`）、界面语言（默认 `en`，可选 `zh`）
  以及上下文窗口；都记在 `~/.qiming/desktop.json`。桌面设置留空时，`qiming.json` 里的 `contextWindow`
  作为回退值。对话框里也显示模型、provider、工作区、会话 id 和版本。
- 窗口打开在 `QIMING_CWD`，没设就用用户主目录。
- 配置与 CLI 相同：`qiming.json`、`QIMING_*`，或 Cline 的 `providers.json`。

## HTTP 接口

| 路由 | 作用 |
|---|---|
| `GET /` + `/app.js` `/markdown.js` `/style.css` `/fonts/*` `/vendor/*` | webview 本体与静态资源 |
| `GET /api/state` | 会话 id、cwd、模型、busy、用量、花费、上下文 token 与窗口、消息 |
| `GET /api/events` | SSE：`state` 快照 + `agent` 事件（15 秒心跳） |
| `GET /api/sessions` | 当前工作区的会话列表（id、标题、创建时间、轮数、模型、花费、tokens） |
| `POST /api/message` `{text, images?}` | 开始一轮（202；运行中 409）；支持最多 4 张 base64 png/jpeg/gif/webp 图片 |
| `POST /api/retry` | 截断最后一条用户消息之后的轮次并重新请求（202） |
| `POST /api/abort`、`POST /api/new`、`POST /api/session` `{id}` | 中止当前轮 / 新开会话 / 切换到某个会话 |
| `PATCH /api/session` `{id, title}` | 重命名会话（只改 metadata，不动 transcript） |
| `DELETE /api/session` `{id}` | 删除已关闭的会话（当前打开的会话会被拒绝） |
| `POST /api/model` `{model}`、`POST /api/workspace` `{cwd}` | 切换模型 / 工作区 |
| `GET /api/settings`、`PUT /api/settings` `{theme?, accent?, fontSize?, language?, contextWindow?, reasoningEffort?}` | 读取 / 部分更新设置（`theme`：light/dark；`fontSize`：12–20（整数像素）；`language`：en/zh；`contextWindow`：null 或正整数；`reasoningEffort`：low/medium/high）；修改 `contextWindow` 或 `reasoningEffort` 立即生效 |
| `GET /api/file?path=` | 工作区内的图片（png/jpg/gif/webp/bmp/avif/svg/ico） |
| `GET /api/health` | 存活检查 |

sidecar 只绑 `127.0.0.1`（端口 `QIMING_PORT`，默认 3210），只服务自己的 webview 目录；`/api/file` 是唯一的
例外，且只返回工作区内、有大小上限的图片文件。页面里永远拿不到 API key。

## Linux 依赖

```bash
sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
```

## 测试

```bash
bun test        # 用脚本化 provider 驱动真实 HTTP API 与 SSE，不调用模型
```

## 截图

在仓库根目录执行 `bun run screenshot:desktop` 可重新生成 `screenshot.png`：用脚本化 provider 起真实的
sidecar 服务真实 webview，再由无头 Chrome 截图。
