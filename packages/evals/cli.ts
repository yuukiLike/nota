import { parseArgs } from 'node:util'
import { readFileSync } from 'node:fs'
import { defaults, evaluate, loadSuite, withLocal, passed, saveReport } from './index.ts'

const { values: args } = parseArgs({
  options: {
    local: { type: 'boolean' },
    live: { type: 'boolean' },
    asr: { type: 'boolean' },
    rounds: { type: 'string' },
    ids: { type: 'string' },
    suite: { type: 'string' },
    a: { type: 'string' },
    b: { type: 'string' },
  },
})
const suite = loadSuite(args.suite)
if (args.local) withLocal(suite)
const config = defaults(suite)
if (args.ids) config.ids = args.ids.split(',')
if (args.rounds) config.rounds = Number(args.rounds)
if (args.asr) config.input = 'asr'
if (args.live) config.mode = 'live'
if ((args.a || args.b) && !args.live) throw Error('离线自检不使用提示词，请明确指定 --live')
if (args.a) config.prompts[0] = readFileSync(args.a, 'utf8').trim()
if (args.b) config.prompts[1] = readFileSync(args.b, 'utf8').trim()
if (config.prompts.some((p) => !p)) throw Error('提示词不能为空')
console.log(
  args.live ? '真实评测 · 会向已配置的服务发送选定样本' : '离线自检 · 两套固定规则，不反映模型效果',
)
const report = await evaluate(suite, config)
const s = report.summary
for (const row of report.rows) {
  const outcomes = (i: number) =>
    row.trials.map((t) => (t[i].error ? '?' : passed(t[i]) ? '✓' : '✗')).join('')
  console.log(
    row.id,
    outcomes(0),
    '→',
    outcomes(1),
    row.name,
    ...new Set(row.trials.flatMap(([, b]) => (b.error ? [b.error] : b.issues))),
  )
}
console.log(
  s.verdict +
    ' · A ' +
    s.a.passed +
    '/' +
    s.paired +
    ' → B ' +
    s.b.passed +
    '/' +
    s.paired +
    ' · 改善 ' +
    s.improved +
    ' · 回退 ' +
    s.regressed +
    ' · 关键错误 ' +
    s.b.critical +
    ' · 异常 ' +
    s.errors,
)
console.log(saveReport(report))
process.exitCode = s.errors ? 2 : s.regressed || s.b.critical ? 1 : 0
