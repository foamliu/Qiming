<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/banner-zh-dark.svg">
    <img src="docs/banner-zh-light.svg" alt="Qiming — 开源的 AI coding agent" width="680">
  </picture>
</p>

<p align="center"><sub><b>简体中文</b> · <a href="README.md">English</a></sub></p>

<p align="center">
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-MIT-fab387?style=flat-square"></a>
  <a href="https://www.npmjs.com/package/qiming"><img alt="npm" src="https://img.shields.io/npm/v/qiming?style=flat-square&color=89b4fa"></a>
  <a href="https://github.com/foamliu/Qiming/actions/workflows/ci.yml"><img alt="tests" src="https://img.shields.io/github/actions/workflow/status/foamliu/Qiming/ci.yml?style=flat-square&label=tests"></a>
  <a href="#安装"><img alt="runtime" src="https://img.shields.io/badge/runtime-node%2018%2B-89b4fa?style=flat-square"></a>
  <a href="https://opentui.com"><img alt="TUI" src="https://img.shields.io/badge/tui-OpenTUI-cba6f7?style=flat-square"></a>
  <img alt="stars" src="https://img.shields.io/github/stars/foamliu/Qiming?style=flat-square&color=fab387&logo=github&logoColor=white">
</p>

<p align="center">
  <img src="docs/screenshot.png" alt="Qiming 终端界面" width="880">
</p>

---

一个循环、一个 `bash` 工具、一份模型自己可编辑的 transcript。没有 plan mode，没有 todo，没有子 agent，
没有审批弹窗，没有自动压缩。系统提示词约 400 tokens。

## 为什么是 Qiming

各个 harness 都在往上加模型必须遵守的结构：plan mode、todo 列表、子 agent 工具、自动压缩。Qiming 反过来
做减法。剩下的东西一屏就能看完——循环、`bash` 工具，以及 `transcript.json`：模型自己读写它，像修仓库里
任何一个文件那样修它。

上下文变小是能量出来的，不只是整洁。同一个基模下，Qiming 在 SWE-bench Verified 上 pass@1 为 89.4%；在
`kimi-k2.6` 与 `glm-5.2` 上用 549K 和 690K token/任务拿到成绩，而 Cline、OpenCode 要 4.2M–4.9M。数据与
注意事项见 [docs/benchmarks.md](docs/benchmarks.md)。

安装前需要知道两件事：没有沙箱、也没有审批弹窗，命令以你的权限运行；不会替你自动压缩，长会话就是长上下文。

## 安装

```bash
npm install -g qiming         # 装上 `qiming` 和 `qiming-mcp`
```

npm 会按你的平台选中预编译二进制（`qiming-<os>-<arch>`）。二进制里内嵌了 Bun、渲染层的原生库和
tree-sitter 资源，因此任意 Node 上 `qiming` 都能直接启动，不需要另外装运行时。平台：`win32-x64`、
`win32-arm64`、`darwin-x64`、`darwin-arm64`、`linux-x64`、`linux-arm64`。用 Bun 的话 `bunx qiming`
装的是同一个包。

或者从源码：`bun install` 之后 `./qiming`（Windows 用 `qiming.cmd`）；想放进 `PATH` 就
`cd packages/cli && bun link`；要自包含二进制就 `bun run build:bin`。

## 使用

```bash
qiming                  # 终端界面
qiming "修一下测试"      # 跑一个任务后退出
qiming --resume         # 继续当前目录最近一次会话
qiming --help           # 全部参数、模型与 provider
```

配上 `OPENAI_API_KEY` 或 `ANTHROPIC_API_KEY` 即可。`qiming init` 会写一份 `qiming.json`，并复用 Cline
最近使用的 provider。

跑基准时：`qiming -p "<任务>" --json --atif run.json` 在输出事件流的同时把这次运行写成
[ATIF](https://github.com/harbor-framework/atif) v1.7 轨迹；`--reasoning-effort low|medium|high`（或环境变量
`QIMING_REASONING_EFFORT`，或 `qiming.json` 里的 `reasoningEffort`）会在 OpenAI 兼容请求里带上
`reasoning_effort`。

## MCP

一个工具就还是一个工具：MCP server 通过随包的 `qiming-mcp` 这个 shell 桥（stdio 与 Streamable HTTP）调用。
在工作区放一份 `mcp.json`，模型就会像普通命令一样跑 `qiming-mcp files --help`——工具 schema 不进 prompt，
读多少内容由管道决定。

字段说明、配置示例与排障见 [docs/mcp.md](docs/mcp.md)。

## 评测

<p align="center">
  <img src="docs/benchmarks.svg?v=2" alt="SWE-bench Verified：Qiming、Pi、OpenCode、Cline 在 deepseek-v4-pro、kimi-k2.6、deepseek-v4-flash 与 glm-5.2 上的 pass@1 与平均 token 消耗" width="880">
</p>

SWE-bench Verified，500 个任务，相同基模，四个 Harness：pass@1 彼此接近，token 差得远。在 `kimi-k2.6` 与
`glm-5.2` 上，Qiming 用 549K 和 690K token/任务达到成绩，而 Cline、OpenCode 要 4.2M–4.9M。实验设置与
注意事项见 [docs/benchmarks.md](docs/benchmarks.md)。

## 开发

```bash
bun test            # 内核、provider（本地假服务）、CLI、桌面 sidecar
bun run typecheck
bun run build       # CLI bundle + sidecar + webview 资源
```

架构见 [docs/design.md](docs/design.md) · 桌面端见 [apps/desktop/README.zh.md](apps/desktop/README.zh.md) ·
发布见 [docs/publish-npm.md](docs/publish-npm.md) · 变更见 [Releases](https://github.com/foamliu/Qiming/releases)

## Star

如果 Qiming 对你有用，点个 star 能让下一个人更容易找到它：
[⭐ star foamliu/Qiming](https://github.com/foamliu/Qiming)。

## License

MIT。Qiming 没有沙箱，也没有审批弹窗：命令以你的权限运行。
