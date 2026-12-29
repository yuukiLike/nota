# Nota · 语音便签

Nota 转写录音，Agent 按需查找历史记录。待办、提醒和日程经你确认后保存。

## 本地运行

Node.js 24 · pnpm 11

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开终端显示的地址，默认离线。

接入模型可运行 `pnpm setup:local`，在 `.env.local` 填入模型配置，设 `NOTA_LIVE=1` 后重启。勿提交密钥。

## 架构与取舍

用网页配对设备，用 App 录音、确认事项。ESP32 按键触发 Mac 录音，固件简单但依赖电脑。

Free 账号每天 10 次，三端共享。运行 `pnpm proof` 验证。

![网页、App 和硬件的交互流程](docs/architecture.svg)

## 网页截图

![回听录音并校对转写](docs/screenshots/voice.png)

![工作台试运行，先检索原话再拟建待办](docs/screenshots/tools.png)

| 设备配对 | 历史检索 | 引用与确认 |
| --- | --- | --- |
| ![连接设备](docs/screenshots/devices.png) | ![检索历史](docs/screenshots/history.png) | ![确认待办](docs/screenshots/confirm.png) |
