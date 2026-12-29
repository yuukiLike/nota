# Suno 接入

此命令独立运行，只接收终端输入的原创描述，不读取 Nota 对话或录音。

- `pnpm suno` 显示离线帮助。
- `pnpm suno connect` 在同一台电脑上打开临时链接，3 分钟内完成 OAuth 授权。授权后仅列出可用工具，凭据随进程退出失效。请勿分享授权链接。
- `pnpm suno connect --create` 额外申请消费额度和写入曲库的权限。核对参数后输入大写 `CREATE` 才会提交并消耗额度，直接回车取消。每次最多提交一次，结果不确定时先查看 [Suno 曲库](https://suno.com/me)。

[适配器](../packages/suno/index.ts)仅用模拟服务验证。若工具名或参数不兼容，命令将停止。
