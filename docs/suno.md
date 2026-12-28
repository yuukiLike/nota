# Suno 接入

使用 [Suno 官方 MCP](https://suno.com/mcp)，无需配置 API Key。Suno 工具与 Nota 的笔记、待办和模型评测分开运行。应用启动、单元测试和默认命令都不会向 Suno 提交内容。

| 命令 | 行为 |
| --- | --- |
| `pnpm suno` | 显示离线帮助 |
| `pnpm exec tsx --test tests/suno.test.ts` | 用本机回调和模拟远端验证 OAuth、工具发现、参数校验、取消和单次确认 |
| `pnpm suno connect` | 在线授权，按页列出工具名称和 JSON Schema，仅申请 `api:v0`，不调用工具 |
| `pnpm suno connect --create` | 额外申请 `credits:spend` 与 `library:write`，在交互终端内确认一次原创请求 |

## 第一次连接

1. 运行 `pnpm suno connect`。在**运行命令的同一台电脑**上打开终端显示的临时链接，3 分钟内完成 Suno 登录并核对授权范围。不要将链接发给其他人。
2. 浏览器回到随机端口的 `127.0.0.1` 后，回终端查看工具清单。本地通过 OAuth 动态注册、PKCE 和随机 state 验证这次授权。凭证只保存在内存里，下次运行会重新授权。
3. 需要创建时单独运行 `pnpm suno connect --create`，完成授权后输入自己的原创描述，核对终端展示的工具与参数。**只有输入大写 `CREATE` 才提交，会使用 Suno 额度。** 直接回车取消。每次连接最多提交一次，无法确认结果时先去 Suno 曲库核对。生成结果保存在 [Suno 曲库](https://suno.com/me)，不自动播放或下载。

## 兼容边界

正式工具列表需要登录。当前仅用模拟服务测试，未执行真实授权或生成。允许的候选名称为 `create_song`、`create_songs`、`create_music`、`generate_song`、`generate_songs`、`generate_music`。这些名称属于本地兼容规则，是否可用取决于实际返回的清单。仅匹配一个支持字符串 `prompt` 的候选，且仅含此字段的请求通过返回的 JSON Schema 校验后，才允许提交。工具名或参数不兼容时会停止。请用 `pnpm suno connect` 核对，再调整 [适配器和白名单](../packages/suno/index.ts) 及[测试](../tests/suno.test.ts)。

适配器只接收用户主动输入的描述，长度为 1 至 1000 字符。未开放任意工具调用、上传录音、改编、发布或自动重试。请仅提交允许处理的原创内容。有关额度与作品保存方式，见 [Suno MCP 常见问题](https://help.suno.com/en/articles/14486145)。
