# Nota 使用与开发指南

[返回首页](../README.md)

把语音和文字整理成摘要、待办、提醒和日程。可查询历史、回听录音，确认后在 Mac 或 iPhone 上存入 Apple 提醒事项和日历。

## 本地运行

使用 [Node.js 24.22.3](../.node-version)、[pnpm 11.14.0](../package.json) 和普通系统账号。安装时按锁文件还原所有依赖。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开[本机网页版](http://127.0.0.1:3000)。默认使用离线规则和免密演示账号，仅供样本体验。处理私人对话前，运行 `pnpm setup:local` 创建[独立账号](security.md)。按[模型配置](models.md)启用 `NOTA_LIVE=1` 后重启即可接入真实模型。

**Apple 接入**　Mac 用户用 `pnpm mac` 启动本机网页，在「待办」中选择导出。iPhone 需要 [Nota 原生构建](apple.md)。

**Free 额度** 每个账号每天 10 次，所有设备共享，上海时间零点重置。原录音重试只计一次，处理最终失败返还额度。运行 `pnpm proof` 验证[并发、重传和进程重启](quota.md)。

**多设备** 在「设备与声纹」分别配对、命名[硬件](atoms.md)和[手机](mobile.md)。在「对话记录」按来源查看仓库、货车等设备的记录。解绑保留历史，每条提醒可指定一部 iPhone。

## 架构与取舍

网页、手机和硬件桥接通过 Fastify 提交任务。[Vercel AI SDK](../packages/agent/run.ts) 驱动工具调用，服务端校验权限、原话与时间。用户确认后保存事项，按需通过 EventKit 写入 Apple。PostgreSQL 用事务管理队列和额度，提交后通知各服务实例，网页通过 SSE、手机通过前台长轮询获取变更。

## 项目结构

```text
apps/
├── web/       客户网页
├── mobile/    手机应用
├── mac/       macOS 确认窗口与系统写入
├── api/       接口、额度与后台任务
├── bridge/    硬件桥接
├── studio/    Agent 工作台
└── lab/       评测平台
packages/
├── agent/
│   ├── run.ts      AI SDK 执行入口
│   ├── tools/      查询历史、创建待办、设置提醒、拟建日程
│   ├── providers/  模型适配与离线规则
│   └── reminders/  提醒时间解析与校验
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

[手机接入](mobile.md) · [硬件接入](atoms.md) · [工作台](studio.md) · [模型评测](evaluation.md)
