# Nota · 语音便签

录音转成便签，随时可查原话。待办、提醒和日程经确认才保存。

## 本地运行

[Node.js 24](.node-version) · [pnpm 11](package.json) · 内置 PostgreSQL

```sh
pnpm install --frozen-lockfile --fetch-timeout=180000
pnpm dev
```

打开[本机网页](http://127.0.0.1:3000)，依次提交「录音样本」里的「先记一笔」和「查后拟建」，每次点「原话无误」。第二条应提示备货 **12 套**。

默认离线，样本自带原话。[接入转写和大模型](docs/models.md)前运行 `pnpm setup:local`，密钥填入 `.env.local`。

## 架构与取舍

![网页、手机和硬件经 Fastify 提交任务，后台从 PostgreSQL 取任务并写回结果](docs/architecture.svg)

- [Vercel AI SDK](packages/agent/run.ts) 统一工具调用，换模型不用重写检索和待办逻辑。
- [PostgreSQL](apps/api/ledger.ts) 兼做队列。按录音 ID 去重，入队和扣次用同一事务，重传不多扣。
- [ESP32](docs/atoms.md) 只传按键信号，固件简单，但得连 Mac 录音。

## 核心目录

```text
apps/
├── web/        网页
├── mobile/     手机 App
├── bridge/     按键与录音
├── mac/        写入日历和提醒事项
├── api/        接口与后台任务
├── studio/     调试 Agent
└── lab/        模型评测
packages/
├── speech/     转写与声纹
├── agent/      模型适配与工具调用
├── memory/     检索原话
└── database/   表结构与事务
firmware/       ESP32 固件
prompts/        提示词
fixtures/       录音与评测样本
tests/          回归测试
```

[完整目录](docs/project.md#项目结构) · [工作台](docs/studio.md) · [评测](docs/evaluation.md) · [三端共享每日 10 次额度 · `pnpm proof`](docs/quota.md)

## 网页截图

![回听录音并校对转写](docs/screenshots/voice.png)

![工作台试运行，先检索原话再拟建待办](docs/screenshots/tools.png)

| 设备配对 | 历史检索 | 引用与确认 |
| --- | --- | --- |
| ![连接设备](docs/screenshots/devices.png) | ![检索历史](docs/screenshots/history.png) | ![确认待办](docs/screenshots/confirm.png) |
