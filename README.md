# Nota · 语音便签

录音转便签，可查原话、建待办、设提醒、排日程。

## 本地运行

Node.js 24 · pnpm 11 · 内置 PostgreSQL

```sh
pnpm install --frozen-lockfile --fetch-timeout=180000
pnpm dev
```

在[本机网页](http://127.0.0.1:3000)提交录音样本「先记一笔」，核对后点「原话无误」。再提交「查后拟建」，核对备货 **12 套** 后点「确认创建」。

默认离线，样本自带原话。[接入模型](docs/models.md)前运行 `pnpm setup:local`，密钥填入 `.env.local`。

## 架构与目录

<img src="docs/architecture.svg" alt="网页、手机和 Mac 提交录音，Fastify 接收请求，PostgreSQL 排队，Worker 转写并调用 Agent，结果回到用户端">

| 模块 | 代码位置 |
| --- | --- |
| 转写 · 工具调用 · 检索 | `packages/speech` · `packages/agent` · `packages/memory` |
| 调试 · 评测 | `apps/studio` · `apps/lab` |
| 固件 · 录音 · 日历 | `firmware` · `apps/bridge` · `apps/mac` |
| 提示词 · 样本 · 测试 | `prompts` · `fixtures` · `tests` |

## 关键取舍

| 选择 | 好处 | 代价 |
| --- | --- | --- |
| TypeScript + Fastify | 前后端共用类型，统一检查请求来源 | 入参仍需 Zod 校验 |
| PostgreSQL 队列 | 按录音 ID 去重，扣次和入队同一事务 | 同账号串行提交 |
| 后台 Worker | 关掉网页也能继续处理 | 需接管中断的任务 |
| ASR → LLM | 能先校对人名和数量 | 转写完才能总结 |
| Vercel AI SDK | 换模型能复用工具 | 需重测模型能否选对工具 |
| 先提议，后写入 | 建日程前能核对时间 | 多一次确认 |
| SSE + 长轮询 | 网页和手机自动更新 | App 仅前台同步 |
| ESP32 按键 + Mac 收音 | 简化固件 | 无法独立录音 |

三端共享每日 10 次额度，重传只扣一次（`pnpm proof`）。

## 网页截图

<img src="docs/screenshots/voice.png" alt="回听录音并校对转写">

<img src="docs/screenshots/tools.png" alt="工作台试运行，先检索原话再拟建待办">

| 设备配对 | 历史检索 | 引用与确认 |
| --- | --- | --- |
| <img src="docs/screenshots/devices.png" alt="连接设备"> | <img src="docs/screenshots/history.png" alt="检索历史"> | <img src="docs/screenshots/confirm.png" alt="确认待办"> |
