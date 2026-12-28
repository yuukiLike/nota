# 中文本地转写

想直接录音，不用每次手填原话，可以在电脑上启用本地转写。无需 MiniMax 密钥或在线语音服务。

**直接体验**　运行 `pnpm dev:voice` 即可使用本地转写和可选声纹，详见[首用说明](../README.md#第一次使用)。只想启用本地转写时，按下方步骤配置。

1. 在工程根目录运行 `pnpm asr:setup`。首次从 [sherpa-onnx 官方发布页](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models) 下载约 78 MB 的 [Paraformer 中文小模型](https://k2-fsa.github.io/sherpa/onnx/pretrained_models/offline-paraformer/paraformer-models.html)，使用系统 `tar` 解压到 `.nota/asr/`。安装前校验压缩包和两个模型文件的 SHA-256，重复执行会复用已安装文件。
2. 将 `NOTA_LOCAL_ASR=1` 写入根目录 `.env.local`，重启 `pnpm dev`。录一段 10 秒以内的普通话。在网页或手机点「试转写」可先核对或改字，预览不扣次。也可以留空直接提交。手填原话优先。ATOM 松手后在电脑上试转写，终端显示文字，确认后才写入便签。要关闭时改回 `0` 并重启。
3. 运行 `pnpm asr:check` 可独立复测。它不下载模型、不访问麦克风、不写入账号，使用随附的合成录音检查能否识别「电池」，并检查静音是否被拒绝。若模型损坏，请先移走 `.nota/asr/` 再运行安装命令。

**请核对原话，尤其是同音词、专名、数量和否定词。** 本机测试中「待办」曾被转成「代板」，数字也可能转为汉字。检查通过仅表示本机能执行推理。如果内容有误，请重新录音或手填原话，避免确认错误的待办。

## 数据范围

- 产品 API 在运行 Nota 的电脑上转写。即使同时配置远端 ASR，也优先用本地模型，失败时不会自动发送录音到云端。若同时启用 `NOTA_LIVE=1`，识别出的文字仍会发给所配置的文本模型。Lab 与 CLI 评测的 `--asr` 另按[评测设置](evaluation.md)执行。
- 通过手机提交时，录音会从手机传给这台电脑。产品录音仍按现有流程保存在 PostgreSQL。转写子进程通过标准输入读取 16 kHz 单声道 PCM16 WAV，仅继承 PATH，15 秒超时，不另存录音。
- 使用固定版本 `sherpa-onnx-paraformer-zh-small-2024-03-09`。校验值及加载逻辑见 [local-asr.ts](../apps/api/local-asr.ts)，安装逻辑见 [asr.ts](../scripts/asr.ts)。也可从[模型作者的固定版本](https://huggingface.co/csukuangfj/sherpa-onnx-paraformer-zh-small-2024-03-09/tree/63ddc3cd0f2810b68289a7b3876e62ef5d53d6df)取得 `model.int8.onnx` 和 `tokens.txt`，放入 `.nota/asr/` 后执行 `pnpm asr:check`。
