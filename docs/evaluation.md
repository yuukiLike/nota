# 怎样比较两版 Nota

## 最快路径

打开 [Lab](http://127.0.0.1:3002)，点「运行评测」。在「评测设置」里可勾选样本和重复轮数。点行查看原话、期望、逐轮结果、检索依据和失败理由。点播放图标才会发声。筛选「回退」定位原本正确、改完出错的样本。

离线自检使用两个固定规则版本。A 故意保留改口前的数量，B 使用最终数量。该差异验证工具能识别错误。**离线模式不读取提示词进行推理，不能据此判断真实 AI 的优劣。**

```sh
pnpm eval
pnpm eval --ids 02,03,04,07 --rounds 3
pnpm eval --local
```

## 样本

[默认套件](../fixtures/suite.json) 用 8 段本地合成的中文录音构成 12 个场景。02 和 03 的问题相同，历史中的 12 套改为 17 套，正确的引用和待办标题都应跟着变化。其他场景包括只记、只查、直接拟建、漏掉否定词、跨账号、未核对原话、历史指令干扰和时间信息。每次尝试单独初始化历史，模型只能从工具获得本人已核对的原话。

在 Lab 点「添加样本」，选短录音并填写原话、目标行为和期望。可指定引用依据、最终数量、必要词和禁用词。浏览器会转换为最长 10 秒、单声道、16 kHz、PCM16 WAV。录音与标注存在本机的 `fixtures/private/`。网页可选择这些样本，CLI 需显式加 `--local`。高级用例可复制默认套件，用 `--suite 文件路径` 读取，启用转写时按输入键从 `fixtures/audio/<输入键>.wav` 取文件。

内置声音由 macOS 的 Tingting 语音合成。文件已随项目提供，有需要才运行 `pnpm fixtures:audio`，这会用本机的 say 和 ffmpeg 重新生成内置 WAV。合成录音不代表真实麦克风或噪声表现。

## 以后接入真实模型

1. 将 [.env.example](../.env.example) 复制为根目录的 `.env.local`。配置 A 的 URL、MODEL、KEY。B 留空继承 A。对比不同模型时设置 B_MODEL，换服务商时同时提供独立 B_URL 与 B_KEY。远端需 HTTPS，本机兼容服务允许 HTTP。
2. 网页 Lab 启用 `NOTA_LAB_LIVE=1` 后重启，从「评测设置」切换到真实模型。**只比较 prompt** 时两边用同一模型。**只比较模型** 时点击「将 A 的提示词复制到 B」。面板中的修改只对当前页面生效。持久化请编辑 [baseline.txt](../prompts/baseline.txt) 和 [candidate.txt](../prompts/candidate.txt)。
3. 产品 Web 单独启用 `NOTA_LIVE=1`，须配置 `NOTA_USERS`，使用 B 模型和 candidate.txt。真实模式会发送提交内容和模型检索到的相关历史。配置 ASR 后，提交录音且原话为空时才会向转写服务发送音频。Web 原件保存在 PostgreSQL 中，目前不自动清除。
4. CLI 只看显式的 `--live` 开关，独立于页面开关。以下命令可能产生费用。每个样本每轮每组最多 3 次模型调用。默认固定标注原话，加 `--asr` 后同一输入录音整批只转写一次，A、B 和各轮共用。加 `--local` 会包含自己添加的样本。只提交获准处理的数据。

```sh
# 固定模型，比较两份提示词
pnpm eval --live --a prompts/baseline.txt --b prompts/candidate.txt --ids 02,03 --rounds 3

# 预先配置两个模型，固定提示词
pnpm eval --live --a prompts/candidate.txt --b prompts/candidate.txt --rounds 3

# 额外检验语音输入链路
pnpm eval --live --asr --ids 01,04,09
```

[MiniMax 预设](minimax.md) 使用专用推理参数和输出上限。通用模型适配器使用 `POST <URL>/chat/completions`，需要支持 `messages`、`tools`、`tool_choice: auto`、温度 0、`max_tokens` 和函数调用。每轮均开放 `search_notes` 和 `create_todo`。转写使用 `POST <ASR_URL>/audio/transcriptions`，发送 multipart 的 model、language 和 file，读取 text 字段。其他协议可扩展 [provider.ts](../packages/agent/provider.ts)。本机测试模拟协议响应，没有验证具体服务商的效果或可用性。

## 解读报告

- 两组在同一用例、同一轮形成一对，交替先后执行。记录模型名、端点指纹、提示词及指纹、套件指纹、工具事件、原文、耗时和服务返回的 token 用量。记录模型名时建议用版本固定的标识。
- 规则按工具行为、引用 ID、必要词、禁用词和数量核对。错误引用、误拟建、数量错误等会单列关键错误。词面匹配可能错判同义表达，开放式摘要质量仍需人工抽查。
- A 错 B 对记一次改善，A 对 B 错记一次回退，重复轮数会计入总对数。任一侧服务异常时该对不进入通过率，单列异常。字符差异忽略标点和空白，保留数字与否定词，不直接判定为模型退步。回退和关键错误应优先复核，即使总分上升。小样本差异不能直接推断线上效果。
- CLI 评测完成后，0 表示没有新增回退及候选关键错误，1 表示有回退或候选关键错误，2 表示存在无法配对的服务错误。配置错误和执行错误也会以非零退出。
- 报告在 `reports/`，页面列出最近 30 份。含提示词、原话、引用和回答，不记录 API 密钥。移除自定义样本不清除既有报告。报告、私有样本、服务数据和本地配置都在 Git 忽略清单内。
