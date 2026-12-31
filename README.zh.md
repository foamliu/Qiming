<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/banner-zh-dark.svg">
    <img src="docs/banner-zh-light.svg" alt="Qiming — 开源的 AI coding agent" width="680">
  </picture>
</p>

<p align="center"><sub><b>简体中文</b> · <a href="README.md">English</a></sub></p>

<p align="center">
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-MIT-fab387?style=for-the-badge&labelColor=1e1e2e"></a>
  <a href="#评测"><img alt="tests" src="https://img.shields.io/badge/tests-199%20passing-a6e3a1?style=for-the-badge&labelColor=1e1e2e"></a>
  <a href="#安装"><img alt="runtime" src="https://img.shields.io/badge/runtime-bundled-89b4fa?style=for-the-badge&labelColor=1e1e2e"></a>
  <a href="https://opentui.com"><img alt="TUI" src="https://img.shields.io/badge/TUI-OpenTUI-cba6f7?style=for-the-badge&labelColor=1e1e2e"></a>
  <img alt="stars" src="https://img.shields.io/github/stars/foamliu/Qiming?style=for-the-badge&labelColor=1e1e2e&color=fab387&logo=github&logoColor=cdd6f4">
</p>

<p align="center">
  <img src="docs/screenshot.png" alt="Qiming 终端界面" width="880">
</p>

---

一个循环、一个 `bash` 工具、一份模型自己可编辑的 transcript。没有 plan mode，没有 todo，没有子 agent，
没有审批弹窗，没有自动压缩。系统提示词约 400 tokens。

## 安装

```bash
pip install qiming-agent      # 装上 `qiming`；运行时一起打包，无需另装
```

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
PyPI 发布见 [docs/publish-pypi.md](docs/publish-pypi.md)

## License

MIT。Qiming 没有沙箱，也没有审批弹窗：命令以你的权限运行。
