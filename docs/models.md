# 模型与转写

运行 `pnpm setup:local` 创建独立账号。在根目录 `.env.local` 中保留 `NOTA_USERS`，选一种方式配置文本模型，修改后重启 `pnpm dev`。密钥只存服务端。启用真实模式后，提交的文字和经授权检索到的原话会发给模型服务，可能产生费用。

## 文本模型

**MiniMax**　将 `NOTA_MINIMAX_KEY` 设为服务密钥。中国站用 `cn`，国际站用 `global`。保留 `NOTA_A_URL`、`NOTA_B_URL` 为空。

```dotenv
NOTA_LIVE=1
NOTA_MINIMAX_REGION=cn
NOTA_MINIMAX_MODEL=MiniMax-M4
```

**其他兼容服务**　配置 `NOTA_LIVE=1`，按[环境变量示例](../.env.example)填写 `NOTA_A_URL`、`NOTA_A_MODEL`、`NOTA_A_KEY`。URL 填 API 根路径，远端使用 HTTPS。服务需支持 Chat Completions 和自动工具调用。

产品使用 B 组，未设置的项继承 A 组。指定独立的 B 组远程地址时也要设置 `NOTA_B_KEY`。切换供应商前先处理完队列。用 `pnpm preflight` 检查配置，实际请求需另行[评测](evaluation.md)。

## 录音转写

- **本地**　运行 `pnpm asr:setup` 下载并校验中文模型，设置 `NOTA_LOCAL_ASR=1`。用 `pnpm asr:check` 检查样本。网页与手机可在提交前试转写、修正专名和数量。模型存放在 `.nota/asr/`。
- **远端**　在真实模式下配置 `NOTA_ASR_URL`、`NOTA_ASR_MODEL` 和 `NOTA_ASR_KEY`。仅在提交录音且原话留空时发送音频。本机转写优先，失败时不会自动切换到远端。
- **全本地体验**　运行 `pnpm dev:voice` 会安装转写和[声纹模型](security.md#声纹)，本次运行关闭网页和 Lab 的云端模型。

普通录音最长 10 秒。核对原话后才能在后续查询中引用。[本地转写](../packages/speech/asr.ts)在运行 Nota 的电脑上完成，启用远端文本模型时，转写后的文字仍会发送给它。
