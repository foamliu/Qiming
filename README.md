# Qiming（启明）

**简体中文** · [English](README.en.md)

**一个把决策权交给模型的极简 agent harness。**

Qiming 是一个 TypeScript agent 内核，形态类似 [cline-core](https://github.com/cline/cline)：一个循环、一层
provider、一份磁盘上的会话、一个工具。系统提示词只有数百 token。和 [FreeHand](https://github.com/microsoft/FreeHand)
一样，它给模型一个 shell 和对自己上下文的控制权，而不是规定计划、todo 列表或审批流程。

```
一个循环  ·  一个工具（bash）  ·  上下文由模型自己编辑
```

## 为什么它小

| 项目 | Qiming |
|---|---|
| 系统提示词 | 约 400 tokens（中文 532 字符），没有按功能堆叠的指令 |
| 工具 | 只有 `bash` |
| 上下文管理 | 模型编辑 `transcript.json`，harness 采纳它的版本 |
| 计划 / todo / 子 agent | 没有——由模型决定 |
| 审批弹窗 | 没有——命令以你的权限运行 |
| 自动压缩 | 没有——模型可以自己缩短上下文 |

每轮工具调用后，harness 追加一行状态（轮次、上下文大小、tokens、花费、耗时）；模型不调用工具、直接回复时
结束。整个协议就这些。

## 目录结构

```
packages/core/       @qiming/core —— 内核
  PROMPT.md            系统提示词模板（可以直接和 FreeHand 的 prompt.md 对比）
  src/agent.ts         循环：模型调用 → 工具调用 → 结果 → 状态行
  src/session.ts       transcript.json、meta.json、日志、完整工具输出
  src/prompt.ts        系统提示词与首条消息的 <context> 块
  src/providers/       openai（Chat Completions）与 anthropic（Messages），都是流式
  src/tools/bash.ts    唯一的工具：超时、杀进程组、中间截断
packages/cli/        @qiming/cli —— OpenCode 风格的终端界面
apps/desktop/        @qiming/desktop —— 本地 sidecar + webview + Tauri 外壳
```

## 快速开始

依赖：[Bun](https://bun.sh) 1.3+ 和一个 shell（`bash`；Windows 上是 Git Bash 或 PowerShell）。

```bash
git clone <本仓库> Qiming
cd Qiming
bun install

# OpenAI（或任何兼容网关）
export OPENAI_API_KEY=sk-...
bun run qiming

# Anthropic，或 DeepSeek 这类兼容网关
export ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic
export ANTHROPIC_API_KEY=sk-...
export ANTHROPIC_MODEL=deepseek-v4-pro
bun run qiming
```

Qiming 依次查找工作目录下的 `qiming.json`、`.qiming/config.json`、`~/.qiming/config.json`。
`bun packages/cli/src/index.ts init` 会写一份初始配置。

```json
{
  "provider": "anthropic",
  "model": "claude-sonnet-4-5",
  "apiBase": "https://api.anthropic.com",
  "apiKeyEnv": "ANTHROPIC_API_KEY",
  "maxOutputTokens": 16000,
  "bashTimeoutMs": 120000,
  "toolOutputMaxChars": 40000,
  "maxTurns": 200,
  "statusLine": true,
  "pricing": { "inputPerMTok": 3, "outputPerMTok": 15 }
}
```

环境变量（`QIMING_PROVIDER`、`QIMING_MODEL`、`QIMING_API_BASE`、`QIMING_API_KEY`、`ANTHROPIC_BASE_URL`、
`ANTHROPIC_MODEL` 等）会覆盖文件；`qiming.json` 只允许上面这些键，写错会直接报错，而不是悄悄不生效。

### 复用 Cline 的 provider 配置

当没有 `qiming.json`、也没有 `QIMING_*` provider 时，Qiming 会读取 Cline 最近使用的 provider：
`~/.cline/data/settings/providers.json`（可用 `QIMING_CLINE_PROVIDERS` 改路径）。provider id、`baseUrl`、
`apiKey`、`model` 和额外 `headers` 按 Cline 存储的原样使用，所以 `deepseek` / `openai-compatible` 配置
不需要再复制 key：

```json
"providers": {
  "deepseek": {
    "settings": {
      "provider": "deepseek",
      "apiKey": "sk-...",
      "model": "deepseek-flash",
      "baseUrl": "https://api.deepseek.com/v1"
    }
  }
}
```

优先级：CLI 参数 → `QIMING_*` → `qiming.json` → Cline `providers.json` → `ANTHROPIC_*` → 默认值。

## 终端界面

```bash
bun run qiming                  # OpenCode 风格全屏：对话、输入框、状态栏
bun run qiming "修一下测试"      # 跑一个任务后退出
bun run qiming -p "..." --json  # 每个事件输出一行 NDJSON
bun run qiming --resume         # 继续当前目录最近一次会话
```

按键：`enter` 发送 · `ctrl+j` 换行 · `esc` 停止本轮 · `ctrl+c` 退出 · `↑/↓` 历史 · `pageup/pagedown`
滚动。斜杠命令：`/help`、`/model`、`/context`、`/session`、`/config`、`/init`、`/new`、`/clear`、`/exit`。

每个会话保存在 `~/.qiming/sessions/<id>/`（可用 `QIMING_HOME` 覆盖）：

```
transcript.json   模型上下文；可编辑，harness 会采纳你的版本
meta.json         轮次、用量、花费
session.log       harness 日志
outputs/          太长、不适合内联的工具输出全文
```

在终端里用 `/context` 可以打印 transcript 路径和大小。会话进行中，模型可以用 `bash` 读取或编辑同一个文件；
下一次请求发送的就是它的版本。

## 桌面应用

桌面端参考 `cline/apps/examples/desktop-app`：本地 sidecar 持有 agent，静态 webview 负责渲染，Tauri 外壳
只提供一个窗口。窗口默认从 `QIMING_CWD`（或用户主目录）启动，`workspace` / `model` 按钮可以切换目录和模型；
关闭窗口会停止它启动的 sidecar。

```bash
cd apps/desktop
bun run dev        # 只跑 sidecar：http://127.0.0.1:3210（也可以直接用浏览器打开）
bun run start      # 启动 sidecar 并打开系统浏览器
bun run dev:app    # 原生窗口（Tauri dev）
bun run build:assets
bun run build:app  # debug 版，不生成安装包
bun run build      # 正式构建 + 安装包，产物在 src-tauri/target/release/bundle
```

HTTP + SSE 协议：`GET /api/state`、`GET /api/events`、`POST /api/message`、`POST /api/abort`、
`POST /api/new`、`POST /api/model`、`POST /api/workspace`。详见 [docs/design.md](docs/design.md)（英文）。

## 测试

```bash
bun test            # 内核、provider（本地假 SSE 服务）、CLI、桌面 sidecar
bun run typecheck
```

测试不会调用真实模型：provider 测试用本地 `Bun.serve` 模拟 SSE，agent 测试注入脚本化的 provider。

SWE-bench / Terminal Bench 的超时、patch 捕获和容器配置见 [docs/benchmarks.md](docs/benchmarks.md)（英文）。

## 安全

Qiming 没有沙箱，也没有审批提示：命令以你的权限运行。不要信任的代码请放进容器或虚拟机。桌面 sidecar 只绑定
`127.0.0.1`，只提供固定的 webview 目录，页面拿不到 API key。

## License

MIT.

