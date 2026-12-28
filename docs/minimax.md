# MiniMax 文本模型

## 先离线跑通

在仓库根目录运行 `pnpm exec tsx --test tests/minimax.test.ts`。测试拦截 HTTP 请求，覆盖区域选择、密钥隔离、工具调用、截断和服务错误。无需账号、数据库或网络。

## 接入账号

将以下配置加入根目录的 `.env.local`，保留 `NOTA_A_*`、`NOTA_B_*` 为空。按密钥所属平台选区域。只填密钥不会启动在线请求。

```dotenv
NOTA_MINIMAX_KEY=
NOTA_MINIMAX_REGION=cn
NOTA_MINIMAX_MODEL=MiniMax-M4
```

- `cn` 默认使用 [中国站](https://platform.minimax.cn/docs/api-reference/text-openai-api) 的 `https://api.minimax.cn/v1`。国际站密钥请设为 `global`，使用 [国际站](https://platform.minimax.io/docs/api-reference/text-openai-api) 的 `https://api.minimax.io/v1`。
- 需要一次小范围在线检查时，运行 `pnpm eval --live --ids 02`。这会向云端发送内置标注原话、提示词及模型检索到的示例记录，可能产生费用。A、B 各最多调用 3 次。报告保存于 `reports/`。
- 产品服务需要 `NOTA_LIVE=1` 和 `NOTA_USERS`，使用 B 配置。Lab 独立使用 `NOTA_LAB_LIVE=1`，在页面选择真实评测。改动后重启服务。仅在服务端保存密钥，设备与手机使用 Nota API。
- 文本模型处理原话和授权检索结果。录音转文字可用[本地中文模型](asr.md)或单独配置 `NOTA_ASR_*`，详见[评测说明](evaluation.md)。

## 手动配置与排错

默认 A、B 都使用同一预设。可单设 `NOTA_B_MODEL` 对比模型，模型名优先级依次为当前组、继承的 A 组、MiniMax 预设。若配置了通用 URL，保留原 A/B 规则，B 默认继承 A。显式 B URL 对应的远端需要单独填写 B 密钥。自定义 URL 和 ASR 不会自动取得 MiniMax 预设密钥。

[官方 Chat Completions 协议](https://platform.minimax.cn/docs/api-reference/text-openai-api) 将思考内容独立返回。Nota 在同一次检索的下一轮请求中带回该字段，最终记录和报告只保存摘要、引用和工具事件等业务结果。预设采用低推理深度和每轮 4096 个输出 token 上限，M4 关闭并行工具调用。达到输出上限时会报告不完整，避免保存截断的答案。收到 HTTP 401 时先核对密钥和平台，429 时检查调用频率和剩余额度。
