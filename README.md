# Nota · 语音便签

## 本地运行

[Node.js 24](.node-version) · [pnpm 11](package.json)

```sh
pnpm install --frozen-lockfile
pnpm dev
```

[网页](http://127.0.0.1:3000)默认离线。运行 `pnpm setup:local` 后按 [.env.example](.env.example) 在 `.env.local` [配置模型](docs/models.md)，设 `NOTA_LIVE=1` 后重启。**勿提交密钥。**

## 架构与取舍

在网页配对 [App](docs/mobile.md) 和 [ATOM](docs/atoms.md)。硬件按键触发 Mac 录音，简化固件但依赖电脑。

![三端提交、Agent 处理和结果同步](docs/architecture.svg)

[Agent](packages/agent/run.ts) 自选工具查原话，待办、提醒和日程经确认才保存。Free 账号三端共享每日 10 次，事务防止超扣。用 [`pnpm proof`](docs/quota.md) 验证。

## 网页截图

**转写后校对**

![回听录音并校正试单名称与数量](docs/screenshots/voice.png)

**[工作台](docs/studio.md)试运行**

![检索原话及拟建待办的调用顺序](docs/screenshots/tools.png)

| 设备配对 | 历史检索 | 引用与确认 |
| --- | --- | --- |
| ![网页连接手机与 ATOM](docs/screenshots/devices.png) | ![按关键词筛选星标对话](docs/screenshots/history.png) | ![核对引用后确认待办](docs/screenshots/confirm.png) |

[Apple 接入](docs/apple.md) · [评测](docs/evaluation.md) · [项目指南](docs/project.md)
