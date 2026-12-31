# Qiming（启明）

**简体中文** · [English](README.md)

**把决策权交给模型的开源 coding agent。**

![qiming 终端](docs/screenshot.png)

一个循环、一个 `bash` 工具、一份模型自己可编辑的 transcript。没有 plan mode，没有 todo，没有子 agent，
没有审批弹窗，没有自动压缩。系统提示词约 400 tokens。

## 安装

```bash
pip install qiming-agent      # 装上 `qiming` 命令（运行需要 Node.js 18+ 或 Bun）

# 或者从源码
git clone <本仓库> Qiming && cd Qiming
bun install && bun link       # 把 `qiming` 放进 PATH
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

## 评测

SWE-bench Verified，500 个任务，相同基模，四个 Harness 均用英文 Prompt。

### deepseek-v4-pro

```
Cline    ██████████████████████         74.4%
Qiming   ███████████████████████████    89.4%
OpenCode ███████████████████████        76.4%
Pi       ████████████████████████       79.2%
```

### kimi-k2.6

```
Cline    ██████████████████████         74.2%
Qiming   ██████████████████████████     85.4%
OpenCode ████████████████████████       78.6%
Pi       █████████████████████████      82.0%
```

### deepseek-v4-flash

```
Cline    ████████████████████           67.4%
Qiming   █████████████████████          71.2%
OpenCode ██████████████████             60.8%
Pi       ████████████████████           67.0%
```

### glm-5.2

```
Cline    ██████████████████████         73.0%
Qiming   █████████████████████          71.4%
OpenCode ██████████████████████         72.8%
Pi       ████████████████████           67.4%
```

Pass@1 ↑。固定基模时，更换 Harness 会显著改变任务表现，而且收益具有模型依赖性——不存在一套对所有模型
都最优的 Agent Loop。以上为初步对照结果，尚未做多轮重复实验。

## 开发

```bash
bun test          # 内核、provider（本地假 SSE 服务）、CLI、桌面 sidecar
bun run typecheck
bun run build     # CLI bundle + sidecar + webview 资源
```

架构见 [docs/design.md](docs/design.md) · 评测配置见 [docs/benchmarks.md](docs/benchmarks.md) ·
桌面端见 [apps/desktop/README.md](apps/desktop/README.md) · PyPI 发布见 [docs/publish-pypi.md](docs/publish-pypi.md)

## License

MIT。Qiming 没有沙箱，也没有审批弹窗：命令以你的权限运行。
