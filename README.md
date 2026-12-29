# Nota

将语音和文字整理成摘要与待办。用户可以检索自己的对话、回听原录音、核对引用，确认后再创建待办。

## 本地运行

使用 Node.js 24、pnpm 11 和普通系统账号。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开[本机网页版](http://127.0.0.1:3000)。默认使用离线规则和免密演示账号，仅供样本体验。处理私人对话前，运行 `pnpm setup:local` 创建[独立账号](docs/security.md)。按[模型配置](docs/models.md)启用 `NOTA_LIVE=1` 后重启即可接入真实模型。

**Free 额度** 每个账号每天 10 次，所有设备共享，上海时间零点重置。运行 `pnpm proof` 验证[并发与重试](docs/quota.md)。

## 架构与取舍

React 客户端通过 Fastify 提交任务。[LangGraph](packages/agent/graph.ts) 负责调度，模型按需检索原话或拟建待办。服务端核验引用，用户确认后写入待办。PostgreSQL 同时保存对话、任务和额度，利用事务防止并发超额，省去独立队列服务。

## 项目结构

```text
apps/
├── web/       客户网页
├── mobile/    手机应用
├── api/       接口、额度与后台任务
├── bridge/    硬件桥接
├── studio/    Agent 工作台
└── lab/       评测平台
packages/
├── agent/     Agent 流程、工具与模型接入
├── memory/    对话检索
├── speech/    音频、转写与声纹
├── database/  数据表、连接与事务
├── client/    设备客户端 SDK
├── ui/        共享组件
├── evals/     评测引擎
└── suno/      Suno 独立接入
firmware/      设备固件
prompts/       模型指令
fixtures/      测试样本
tests/         回归测试
scripts/       安装与检查
docs/          使用说明
plan/          模块规划
```

[手机接入](docs/mobile.md) · [硬件接入](docs/atoms.md) · [工作台](docs/studio.md) · [模型评测](docs/evaluation.md)
