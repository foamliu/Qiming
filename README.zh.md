# Qiming（启明）

**简体中文** · [English](README.md)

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
| 系统提示词 | 约 400 tokens，没有按功能堆叠的指令 |
| 工具 | 只有 `bash` |
| 上下文管理 | 模型编辑 `transcript.json`，harness 采纳它的版本 |
| 计划 / todo / 子 agent | 没有——由模型决定 |
| 审批弹窗 | 没有——命令以你的权限运行 |
| 自动压缩 | 没有——模型可以自己缩短上下文 |

每轮工具调用后，harness 追加一行状态（轮次、上下文大小、tokens、花费、耗时）；模型不调用工具、直接回复时
结束。整个协议就这些。

## 评测

同题对照：SWE-bench Verified，固定 500 个任务；相同基模下对比四个 Harness，均使用英文 Prompt
（数据来自 EDA_Agent_Specializing_Harness_V9 第 5 节）：

| SWE-bench Verified（N=500） | Cline | **Qiming** | OpenCode | Pi |
|---|---|---|---|---|
| deepseek-v4-pro · Pass@1 | 74.4% | **89.4%** | 76.4% | 79.2% |
| kimi-k2.6 · Pass@1 | 74.2% | **85.4%** | 78.6% | 82.0% |
| deepseek-v4-flash · Pass@1 | 67.4% | **71.2%** | 60.8% | 67.0% |
| glm-5.2 · Pass@1 | **73.0%** | 71.4% | 72.8% | 67.4% |
| deepseek-v4-pro · 平均 token / 任务 | **3.7M** | 4.6M | 3.8M | 4.6M |
| kimi-k2.6 · 平均 token / 任务 | 4.2M | **549.1K** | 4.5M | 1.6M |
| deepseek-v4-flash · 平均 token / 任务 | **2.3M** | 3.1M | 3.0M | 7.0M |
| glm-5.2 · 平均 token / 任务 | 4.9M | **689.9K** | 1.7M | 1.6M |

固定基模时，更换 Harness 会显著改变任务表现，而且收益具有模型依赖性——不存在一套对所有模型都最优的
Agent Loop。以上为初步对照结果，尚未做多轮重复实验。

## 快速开始

依赖：[Bun](https://bun.sh) 1.3+ 和一个 shell（`bash`；Windows 上是 Git Bash 或 PowerShell）。

```bash
pip install qiming-agent          # 装上 `qiming` 命令；运行需要 Node.js 18+ 或 Bun
```

从源码运行：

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

Qiming 依次查找工作目录下的 `qiming.json`、`.qiming/config.json`、`~/.qiming/config.json`；
`qiming init` 会写一份初始配置。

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

环境变量会覆盖文件；`qiming.json` 只允许上面这些键，写错会直接报错。优先级：CLI 参数 → `QIMING_*` →
`qiming.json` → Cline `providers.json` → `ANTHROPIC_*` → 默认值（详见 [docs/design.md](docs/design.md)）。
没有 `qiming.json` 时，Qiming 会复用 Cline 最近使用的 provider
（`~/.cline/data/settings/providers.json`，可用 `QIMING_CLINE_PROVIDERS` 改路径）。

## 用法

```bash
bun run qiming                  # OpenCode 风格全屏：对话、输入框、状态栏
bun run qiming "修一下测试"      # 跑一个任务后退出
bun run qiming -p "..." --json  # 每个事件输出一行 NDJSON
bun run qiming --resume         # 继续当前目录最近一次会话
bun run qiming --lang zh        # 系统提示词用中文（默认英文）
```

按键：`enter` 发送 · `ctrl+j` 换行 · `esc` 停止本轮 · `ctrl+c` 退出 · `↑/↓` 历史 · `pageup/pagedown` 滚动。
斜杠命令：`/help`、`/model`、`/context`、`/session`、`/config`、`/init`、`/new`、`/clear`、`/exit`。

每个会话保存在 `~/.qiming/sessions/<id>/`（可用 `QIMING_HOME` 覆盖）：

```
transcript.json   模型上下文；可编辑，harness 会采纳你的版本
meta.json         轮次、用量、花费
session.log       harness 日志
outputs/          太长、不适合内联的工具输出全文
```

桌面端（Tauri + 本地 sidecar）见 [apps/desktop/README.md](apps/desktop/README.md)。

## 开发

```bash
bun test            # 内核、provider（本地假 SSE 服务）、CLI、桌面 sidecar
bun run typecheck
bun run build       # CLI bundle + sidecar + webview 资源
bun run release 0.2.0   # 改版本号、跑测试、打 tag
```

测试不会调用真实模型。SWE-bench / Terminal Bench 的配置见 [docs/benchmarks.md](docs/benchmarks.md)，
架构说明见 [docs/design.md](docs/design.md)。

```
packages/core/       @qiming/core —— 内核
  PROMPT.md            系统提示词模板（可直接和 FreeHand 的 prompt.md 对比）
  src/agent.ts         循环：模型调用 → 工具调用 → 结果 → 状态行
  src/session.ts       transcript.json、meta.json、日志、完整工具输出
  src/prompt.ts        系统提示词与首条消息的 <context> 块
  src/text.ts          harness 文本（工具结果、状态行）的英文 / 中文两版
  src/providers/       openai（Chat Completions）与 anthropic（Messages），都是流式
  src/tools/bash.ts    唯一的工具：超时、杀进程组、中间截断
packages/cli/        @qiming/cli —— OpenCode 风格的终端界面
apps/desktop/        @qiming/desktop —— 本地 sidecar + webview + Tauri 外壳
```

## 安全

Qiming 没有沙箱，也没有审批提示：命令以你的权限运行。不要信任的代码请放进容器或虚拟机。桌面 sidecar 只绑定
`127.0.0.1`，只提供固定的 webview 目录，页面拿不到 API key。

## License

MIT.
