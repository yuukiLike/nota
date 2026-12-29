# 模型与转写

运行 `pnpm setup:local` 创建独立账号。首次创建的 `.env.local` 包含[配置模板](../.env.example)和 `NOTA_USERS`。已有文件会保留原配置，缺少的字段可以从模板补入。只在服务端设置真实密钥，不要把它写进模板或提交到仓库。修改后重启 `pnpm dev`。启用真实模式后，提交的文字和经授权检索到的原话会发给模型服务，可能产生费用。

## 文本模型

**DeepSeek**　用下面的值替换 `.env.local` 中的同名设置，先运行 `pnpm asr:setup` 安装中文转写模型。网页录音结束后自动转写，核对并提交才会调用 DeepSeek。使用下方官方地址时可沿用服务端环境变量 `DEEPSEEK_API_KEY`，也可以单独填写 `NOTA_A_KEY`。只接一个模型时 B 组留空。运行 `pnpm preflight` 可检查配置，不会调用付费模型。

```dotenv
NOTA_LIVE=1
NOTA_LOCAL_ASR=1
NOTA_A_URL=https://api.deepseek.com
NOTA_A_MODEL=deepseek-flash
NOTA_A_KEY=
```

**MiniMax**　将 `NOTA_MINIMAX_KEY` 设为服务密钥。中国站用 `cn`，国际站用 `global`。保留 `NOTA_A_URL`、`NOTA_B_URL` 为空。

```dotenv
NOTA_LIVE=1
NOTA_MINIMAX_REGION=cn
NOTA_MINIMAX_MODEL=MiniMax-M4
```

**其他兼容服务**　配置 `NOTA_LIVE=1`，按[环境变量示例](../.env.example)填写 `NOTA_A_URL`、`NOTA_A_MODEL`、`NOTA_A_KEY`。URL 填 API 根路径，远端使用 HTTPS。服务需支持 Chat Completions 和自动工具调用。

产品使用 B 组，未设置的项继承 A 组。指定独立的 B 组远程地址时也要设置 `NOTA_B_KEY`。切换供应商前先处理完队列。用 `pnpm preflight` 检查配置，实际请求需另行[评测](evaluation.md)。

## 录音转写

在网页「随手记」的空白便签里，按住右侧 Option（⌥）键，看到录音计时后说话，松开结束。首次使用请允许浏览器访问麦克风，授权时若已松手，再按住一次。切到其他窗口会停止按键录音。开启本地转写后，松手自动显示原话，不扣额度。核对后点「提交」才会交给 Agent 处理。

点「提交」就能按住右侧 Option 录下一段，不用等上一段处理完。若上一段没有收到回执，新录音会暂存在当前页面。可原样重试上一段，再核对新录音。暂存期间请勿刷新或关闭页面。

- **本地**　运行 `pnpm asr:setup` 下载并校验中文模型，设置 `NOTA_LOCAL_ASR=1`。用 `pnpm asr:check` 检查样本。网页与手机可在提交前试转写、修正专名和数量。模型存放在 `.nota/asr/`。
- **远端**　在真实模式下配置 `NOTA_ASR_URL`、`NOTA_ASR_MODEL` 和 `NOTA_ASR_KEY`。仅在提交录音且原话留空时发送音频。本机转写优先，失败时不会自动切换到远端。
- **转写和声纹**　运行 `pnpm dev:voice` 会安装转写和[声纹模型](security.md#声纹)。网页沿用 `NOTA_LIVE` 设置，Lab 关闭云端模型。

普通录音最长 10 秒。核对原话后才能在后续查询中引用。[本地转写](../packages/speech/asr.ts)在运行 Nota 的电脑上完成，启用远端文本模型时，转写后的文字仍会发送给它。

## 问答与记录

直接问“一箱西红柿 12 斤，15 箱共几斤？”即可看到回答。要试历史查询，可以先提交“刚收了 63 斤西红柿，每斤 2 元，只记一下”。如果是录音，再点「原话无误」。接着问“上次我收了多少斤西红柿？”，可在回答下核对引用原话。

检索只看同一账号在本次提交前已经核对的原始记录。按关键词从新到旧取最多 5 条，问“我之前存过什么记录？”可回顾最近 5 条。标为普通问答的对话仍可在「对话记录」中找到。重置开发额度会保留记录。
