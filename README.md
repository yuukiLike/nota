# Nota

用一句话记录细节，从原话里找回依据，确认后创建一条可勾选的站内待办。

## 先跑通一次

使用 Node.js 24、pnpm 11 和普通系统用户。首次安装需要联网，无需 Docker。

```sh
pnpm install --frozen-lockfile
pnpm smoke
```

`pnpm smoke` 会在临时 PostgreSQL 上用离线规则完成虚拟 AtomS3R 和手机配对、样本录音提交、同单重试、回听接口验证、核对原话、确认与完成待办、删除录音和解绑。无需硬件、麦克风、密钥或浏览器，不消耗日常账号额度。想知道电脑还缺什么，运行 `pnpm preflight`。

## 动手学 Agent

在仓库根目录运行 `pnpm agent`，打开[本机学习页](http://127.0.0.1:3003/)。端口已占用时以终端打印的地址为准。点「下一步」或按左右方向键，在第 96–101 行观察消息怎样从两条变成四条。再点「编辑输入」，把原话里的 12 套改成 17 套，看看提议怎样变化。

「源码导读」展示迁移前 `fd41bc7` 的[完整 119 行入口文件](fixtures/agent-119/index.ts)。这个快照依赖原项目的其他文件，不能单独执行。学习页构建时取出其中的参数校验和 `runAgent` 函数，在浏览器里用[本地规则](packages/agent/local.ts)模拟模型，检索只读示例文本。无需密钥、数据库或录音，刷新即重置。当前产品仍使用 [LangGraph 版本](packages/agent/index.ts)。

## 第一次使用

**推荐直接跑 `pnpm dev:voice`**（macOS 或 Linux）。首次会创建本机独立账号并显示初始密码，已有账号则沿用。下载并校验中文转写和声纹模型，合计约 105 MB。之后打开 [Nota](http://127.0.0.1:3000)，录一句话，点「试转写」改字，再点「提交」。还没准备好麦克风时可以用「录音样本」。声纹需另行同意登记。此命令仅在本次启动启用本地语音，强制关闭 Web 和 Lab 的云端模型。

- **只体验**　运行 `pnpm dev`，打开 [Nota](http://127.0.0.1:3000)，点击「录音样本」。演示账号没有密码，请只用样本。
- **准备记录个人内容**　如果只需要文字和手填原话，先运行 `pnpm setup:local` 创建独立账号，保存初始密码，再运行 `pnpm dev`。已有账号配置会保留。登录后点「连接设备」或「账户设置 → 设备与声纹」，按提示操作。
- **没有硬件也能试**　服务启动后另开终端运行 `pnpm bridge --sample`，在网页点「连接 ATOM」，输入一次性码。确认提交后，回到网页核对原话、创建待办。这一步写入当前账号，使用 1 次额度。

| 需要接入 | 从这里开始 |
| --- | --- |
| [AtomS3 / AtomS3R](docs/atoms.md) | `pnpm bridge --list` 查看串口。标准机型通过 USB 触发 Mac 麦克风，需 FFmpeg。已装固件时运行 `pnpm bridge` |
| [安装与升级固件](docs/atoms.md#首装升级与回退) | `pnpm firmware build` 构建两种板型。先按实物核对板型、备份，再用 `install` 或 `upgrade` 预检。写入需显式确认 |
| [React Native 手机端](docs/mobile.md) | `pnpm mobile` 启动 Expo。支持前台录音、回听、待办和解绑。无线真机需独立 HTTPS 入口 |
| [电脑本地转写](docs/asr.md) | `pnpm asr:setup` 后设置 `NOTA_LOCAL_ASR=1`。网页和手机可以先试转写，ATOM 在终端核对 |
| [安全与声纹](docs/security.md) | `pnpm voice:setup` 下载并校验模型。独立账号设置 `NOTA_VOICE=1` 后重启，主动登记才保存模板。声纹只提示音色 |
| [MiniMax](docs/minimax.md) | 设置服务端 `NOTA_MINIMAX_KEY` 和区域。显式开启真实模式后使用文本模型，可搭配本机转写或另配 `NOTA_ASR_*` |
| [Suno](docs/suno.md) | `pnpm suno` 查看离线帮助。`pnpm suno connect` 登录并发现工具，生成需另行确认 |

## 本地运行

已在 macOS arm64 验证，默认使用内嵌 PostgreSQL 17。

- [Nota 网页版](http://127.0.0.1:3000) 同时提供 Node.js API。未配置账号时自动进入演示账号，点头像可切换另一账号。
- [对话记录](http://127.0.0.1:3000/#history) 按当前账号分页显示原话和助手回复，可搜索、标星、回听录音和处理待确认事项。
- [Nota Studio](http://127.0.0.1:3000/#studio) 从头像菜单的「Agent 工作台」进入，可在画布上维护 Agent、分配工具、离线试运行并查看调用记录。详见[工作台说明](docs/studio.md)。
- [转写纠错审核](http://127.0.0.1:3000/#vocabulary) 在 Studio 里查看本机试转写修正产生的候选。只有收录后的写法才会进入「校对用词」建议。详见[词库说明](docs/vocabulary.md)。
- [Nota Lab](http://127.0.0.1:3002) 用来对比测试。单独运行用 `pnpm dev:lab`，不需要启动数据库。
- `pnpm dev` 构建两个前端后启动服务。修改前端后重启，已有构建可用 `pnpm start`。按 Ctrl+C 停止。数据保留在 `.nota/`。
- 默认仅监听本机。端口冲突、独立 PostgreSQL 和模型配置见 [.env.example](.env.example)。使用独立数据库时设置 `NOTA_DATABASE_URL`，启动时自动建表，多个实例必须连接同一个库。

## 不开口试一次

点「录音样本」，选「先记一笔」，提交后点「原话无误」。再选「查后拟建」提交，核对引用中的「30 套，改成 12 套」。第二段没有数量，提议应为 12 套。再次核对原话并确认创建后，到「待办」勾选，刷新查看结果。共使用 2 次额度。音频只在主动点播放时出声。

**默认离线。** 随附合成录音与标注原话，使用规则替身演示工具流程。上传自己的短录音时可手填原话。真实模型和语音转写默认关闭，本轮未做供应商实测。实例仅用于本地开发，演示账号无密码，请勿公开暴露。

## 架构与关键取舍

便签和词库使用两张独立的 LangGraph 图。便签模型通过 LangChain 工具检索原话、拟建待办。用户修正本机试转写的内容并提交后，词库助手会提取候选并查重。只有在 Studio 中审核收录的词条才会用于后续草稿校对。[工作台指南](docs/studio.md#看懂一次执行)介绍了如何对照完整流程和试运行路径，并附有对应代码。

pnpm monorepo 中两个 React 页面复用组件。Expo 和串口桥接共用 TypeScript 客户端，所有录音入口使用同一 WAV 头。Fastify 提供 Node.js API。PostgreSQL 同时保存记录、任务与额度。按账号加锁，按上海自然日分配 10 个唯一位置，重试沿用原单，终败释放。后台 Worker 以租约领单，过期结果无权写回。真实模式由模型自主选择检索原话、拟建待办或直接回答，服务端校验引用，只有本人确认才能落库。Lab 共用 Agent，隔离样本和账本，以相同输入做成对评测。

## 验证

| 命令 | 可核查的结果 |
| --- | --- |
| `pnpm eval --rounds 3` | 12 个样本 × 3 轮离线对照，写入本机 JSON 报告 |
| `pnpm proof` | 临时真实 PostgreSQL 和两个 HTTP 实例验证每日 10 次、重放、故障与账号隔离 |
| `pnpm test` | 设备权限、声纹、串口与升级、手机音频、模型协议、网络错误和评测规则 |
| `pnpm asr:check` 与 `pnpm voice:check` | 安装模型后，分别验证本地转写和声纹推理 |
| `pnpm test:voice` | 安装两个模型和 Chromium 后，用真实本机模型及合成音频验证网页试转写、改字、声纹登记、比对与删除 |
| `pnpm build:mobile` | 导出 iOS 与 Android 的 Metro 资源包 |
| `pnpm firmware build` | 用 PlatformIO 编译两种板型，不执行写入 |
| `pnpm check` | 类型检查、自动化测试、网页构建、极简链路、额度验证和桌面及移动布局回归。首次缺少 Chromium 时先运行 `pnpm exec playwright install chromium` |

[额度证明与限制](docs/quota.md) · [样本、提示词、模型和批量评测](docs/evaluation.md)

[持续集成](.github/workflows/verify.yml) 在主分支推送和拉取请求上执行 `pnpm check`、双平台手机资源导出和双板固件构建。构建需要联网下载工具链。流程不注入供应商凭据，不刷写设备。
