# Qiming（启明）

**简体中文** · [English](README.md)

<p align="center">
  <b>把决策权交给模型的开源 coding agent。</b>
</p>

<p align="center">
  <img src="docs/screenshot.png" alt="Qiming 终端界面" width="880">
</p>

<p align="center">
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-MIT-fab387?style=for-the-badge&labelColor=1e1e2e"></a>
  <a href="#评测"><img alt="tests" src="https://img.shields.io/badge/tests-193%20passing-a6e3a1?style=for-the-badge&labelColor=1e1e2e"></a>
  <a href="#安装"><img alt="runtime" src="https://img.shields.io/badge/runtime-bundled-89b4fa?style=for-the-badge&labelColor=1e1e2e"></a>
  <a href="https://opentui.com"><img alt="TUI" src="https://img.shields.io/badge/TUI-OpenTUI-cba6f7?style=for-the-badge&labelColor=1e1e2e"></a>
  <a href="#安装"><img alt="python" src="https://img.shields.io/badge/python-3.9%2B-f9e2af?style=for-the-badge&labelColor=1e1e2e"></a>
  <img alt="stars" src="https://img.shields.io/github/stars/foamliu/Qiming?style=for-the-badge&labelColor=1e1e2e&color=fab387&logo=github&logoColor=cdd6f4">
</p>

一个循环、一个 `bash` 工具、一份模型自己可编辑的 transcript。没有 plan mode，没有 todo，没有子 agent，
没有审批弹窗，没有自动压缩。系统提示词约 400 tokens。

## 安装

```bash
pip install qiming-agent      # 装上 `qiming` 命令，不需要额外运行时
```

从源码：

```bash
git clone <本仓库> Qiming && cd Qiming
bun install
./qiming                      # 直接从源码跑；Windows 上用 `qiming.cmd`
cd packages/cli && bun link   # 或者：通过 ~/.bun/bin 把 `qiming` 放进 PATH
bun run build:bin             # 或者：打自包含二进制 dist/qiming 与 dist/qiming-mcp
```

## 使用

```bash
qiming                  # 终端界面
qiming "修一下测试"      # 跑一个任务后退出
qiming -p "..." --json  # 每个事件一行 NDJSON
qiming --resume         # 继续当前目录最近一次会话
qiming --lang zh        # 系统提示词用中文（默认英文）
```

配好 key 就能跑：

```bash
export OPENAI_API_KEY=sk-...                                            # OpenAI
export ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic            # 或兼容网关
export ANTHROPIC_API_KEY=sk-... ANTHROPIC_MODEL=deepseek-v4-pro
```

`qiming init` 会写一份 `qiming.json`；它也会复用 Cline 最近使用的 provider。

## MCP：不增加第二个工具

Qiming 仍然只有一个工具 `bash`。MCP server 从 shell 通过 `packages/mcp` 里的 `qiming-mcp`（stdio 与
Streamable HTTP）调用——不改 agent，也不改 prompt。`build:bin` 和 Python wheel 会把它和 `qiming` 一起打包，
一次安装两边都有：

```bash
bun run link:mcp                   # 或者：cd packages/mcp && bun link；仓库根也可以 bun run mcp --
qiming-mcp --list                  # 从 mcp.json 列出已配置的 server
qiming-mcp doctor                  # 逐个拉起 server、握手，报告工具数与耗时
qiming-mcp files --help            # 每个工具一行：名字、参数、描述
qiming-mcp files read_text_file --help
qiming-mcp files read_text_file path=README.md | head -20
qiming-mcp github search_repositories query=qiming --json '{"perPage":5}' --raw | jq .
```

`mcp.json` 放在工作目录、`.qiming/mcp.json` 或 `~/.qiming/mcp.json`（`QIMING_MCP_CONFIG` 可整体覆盖）：

```json
{
  "mcpServers": {
    "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"] },
    "github": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": { "GITHUB_TOKEN": "${GITHUB_TOKEN}" }
    },
    "remote": {
      "type": "http",
      "url": "https://example.com/mcp",
      "headers": { "Authorization": "Bearer ${REMOTE_TOKEN}" }
    }
  }
}
```

`command`、`args`、`env`、`cwd`、`url`、`headers` 里的 `${VAR}` 与 `${VAR:-fallback}` 会从环境变量取值，
令牌不必写进 `mcp.json`（缺变量时会指出是哪个字段）。单个 server 还可以设自己的 `timeoutSeconds`，
命令行上的 `--timeout` 仍然优先。`"type": "http"` 走 Streamable HTTP 而不是拉起子进程
——支持 JSON 与 SSE 响应、`Mcp-Session-Id` 自动续传、每个请求都带上配置的 headers。

每次调用都会按需拉起 server、走 MCP 协议并输出文本内容（`--raw` 输出完整 JSON）；退出码 0 正常、
1 工具报错、2 用法/配置/server 错误。模型看到的只是一条普通 shell 命令：工具 schema 不进 prompt，
`--help` 就是发现入口，管道让模型自己决定读多少上下文。字段说明、配置示例与排障：
[docs/mcp.md](docs/mcp.md)。

## 评测

<p align="center">
  <img src="docs/benchmarks.svg?v=2" alt="SWE-bench Verified：Qiming、Pi、OpenCode、Cline 在 deepseek-v4-pro、kimi-k2.6、deepseek-v4-flash 与 glm-5.2 上的 pass@1 与平均 token 消耗" width="880">
</p>

SWE-bench Verified，500 个任务，相同基模，四个 Harness 均用英文 Prompt。上半部分是 pass@1 ↑，下半部分
是同一批运行里每个任务的平均 token 消耗，每个模型跑一次。固定基模时，更换 Harness 会显著改变任务表现，
而且收益具有模型依赖性——不存在一套对所有模型都最优的 Agent Loop。token 维度的差别比成功率更大：在
`kimi-k2.6` 和 `glm-5.2` 上，Qiming 用 549.1K 和 689.9K token/任务就达到了它的 pass@1，而 Cline 与
OpenCode 分别要 4.2M/4.5M 和 4.9M/1.7M；但在两个 deepseek 模型上，它比 Cline 略多花一点。以上为初步对照
结果，尚未做多轮重复实验。

## 开发

```bash
bun test          # 内核、provider（本地假 SSE 服务）、CLI、桌面 sidecar
bun run typecheck
bun run build     # CLI bundle + sidecar + webview 资源

bun run screenshot   # 用真实 TUI 重画 docs/screenshot.png
bun run chart        # 按 docs/benchmarks.json 重画 docs/benchmarks.svg
```

架构见 [docs/design.md](docs/design.md) · MCP 配置见 [docs/mcp.md](docs/mcp.md) ·
评测配置见 [docs/benchmarks.md](docs/benchmarks.md) · 桌面端见 [apps/desktop/README.zh.md](apps/desktop/README.zh.md) ·
PyPI 发布见 [docs/publish-pypi.md](docs/publish-pypi.md)

## License

MIT。Qiming 没有沙箱，也没有审批弹窗：命令以你的权限运行。
