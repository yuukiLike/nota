# 模型评测

用 `pnpm dev:lab` 启动[本机 Lab](http://127.0.0.1:3002)，也可随 `pnpm dev` 启动。在「评测设置」中选择样本和轮数，运行后按回退、引用错误或误建待办筛查。

## 离线回归

```sh
pnpm eval --rounds 3
```

默认运行 [12 个通用场景](../fixtures/suite.json)与 [20 个西红柿经营场景](../fixtures/tomato.json)。离线 A、B 为固定规则，用于验证工具和评分逻辑，不能据此判断模型质量。

## 西红柿收购与销售

样本 13 至 32 覆盖过秤、分级、进销价、分车送货、损耗、尾款、回筐和出差。18、19 使用相同的送货请求，只替换早班订单。20 同时提供两份冲突原话，必须追问。27 至 31 区分定时提醒、普通待办、时间缺失和只记录。涉及相对日期的用例固定提交时刻，跨年也可复跑。

```sh
pnpm eval --suite fixtures/tomato.json
```

运行 `pnpm exec tsx --test tests/tomato.test.ts tests/reminder-api.test.ts`，在临时数据库验证跨次对话、引用、确认去重和手机搜索。评测不会触发手机通知。

## 日程与普通提醒

[日程回归测试](../tests/evals.test.ts)固定提交时刻，检查「下周三下午三点约张总吃饭，提前一天提醒我」及缺少具体时刻的情况。运行 `pnpm exec tsx --test tests/calendar-agent.test.ts tests/evals.test.ts` 可复查，无需连接手机。

自定义评测文件用 `now` 固定提交时刻，`expect.action` 填 `calendar`，并在 `expect.calendar` 填写 UTC 时间 `startAt`、`endAt` 和可选的正整数 `alarmMinutesBefore`。工具记录和提议中的时间都要匹配。普通提醒仍用 `reminder` 与 `remindAt`，缺少具体时刻应追问时用 `ask-time`。

## 真实模型对照

先[配置模型](models.md)。网页 Lab 单独开启 `NOTA_LAB_LIVE=1`，命令行使用 `--live`。真实评测会发送提示词、原话和检索样本，可能产生费用。每个样本每轮每组最多调用文本模型 3 次。

```sh
# 同一模型对比两份指令
pnpm eval --live --ids 02,03 --rounds 3

# 两组模型使用同一份指令
pnpm eval --live --a prompts/candidate.txt --b prompts/candidate.txt

# 额外向已配置的转写服务发送录音
pnpm eval --live --asr --ids 01,04,09
```

面板中的指令仅在当前页面有效。[原始指令](../prompts/baseline.txt)和[候选指令](../prompts/candidate.txt)保存在仓库中。每条录音在同批评测中只转写一次。

## 结果与数据

- A 对 B 错计回退，反向计改善。服务异常单列。退出码 0 表示无新增回退及候选关键错误，1 表示回退或关键错误，2 表示有服务异常。
- 自定义录音及标注存入 `fixtures/private/`，命令行加 `--local` 才会包含它们。只使用获准处理的内容。
- `reports/` 保存原话、引用、回答和配置。移除样本不会删除既有报告。
