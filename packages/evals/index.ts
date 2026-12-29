import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import {
  InvalidOutput,
  ServiceError,
  chatModel,
  localModel,
  prompt,
  provider,
  runAgent,
  transcribe,
  type Model,
  type Result,
} from '@nota/agent'
import { join } from 'node:path'
import { dataRoot, audioFile } from './local.ts'
export { withLocal, addSample, removeSample, privateSample, audioFile } from './local.ts'
import { grade, transcriptDiff, loadSuite, makeSearch, type Sample, type Suite } from './suite.ts'
export { loadSuite, grade, type Suite, type Sample }
export type Settings = {
  mode: 'offline' | 'live'
  input: 'reference' | 'asr'
  rounds: number
  ids: string[]
  prompts: [string, string]
}
export function defaults(suite: Suite): Settings {
  return {
    mode: 'offline',
    input: 'reference',
    rounds: 1,
    ids: suite.cases.map((c) => c.id),
    prompts: [prompt('baseline'), prompt('candidate')],
  }
}
const hash = (content: string | Buffer) => createHash('sha256').update(content).digest('hex')
export type Attempt = {
  result?: Result
  ms: number
  issues: string[]
  critical: boolean
  error?: string
}
type Pair = [Attempt, Attempt]
export type Row = Sample & {
  inputText: string
  heard?: string
  asrDiff?: ReturnType<typeof transcriptDiff>
  audioHash?: string
  trials: Pair[]
}
type Variant = { name: string; model: Model; system: string; endpoint?: string }

function variants(options: Settings): [Variant, Variant] {
  if (options.mode === 'offline') {
    return [
      { name: '旧规则 · 故障样本', model: localModel(true), system: '' },
      { name: '本地规则', model: localModel(), system: '' },
    ]
  }
  const make = (key: 'A' | 'B', index: number) => {
    const config = provider(key)
    return {
      name: config.model,
      model: chatModel(config),
      system: options.prompts[index],
      endpoint: hash(config.base),
    }
  }
  return [make('A', 0), make('B', 1)]
}
const unavailable = (error: unknown, ms = 0): Attempt => ({
  ms,
  issues: [],
  critical: false,
  error: error instanceof ServiceError ? error.message : '执行异常，请检查配置或输入',
})
async function attempt(suite: Suite, row: Row, variant: Variant): Promise<Attempt> {
  const start = performance.now()
  const elapsed = () => Math.round(performance.now() - start)
  try {
    const result = await runAgent(
      row.heard ?? row.inputText,
      variant.system,
      variant.model,
      makeSearch(suite, row),
      { now: row.now ? new Date(row.now) : undefined },
    )
    return { result, ms: elapsed(), ...grade(row.expect, result) }
  } catch (error) {
    if (error instanceof InvalidOutput) return { ms: elapsed(), issues: [error.message], critical: true }
    return unavailable(error, elapsed())
  }
}

export const passed = (t: Attempt) => !t.error && t.issues.length === 0
export function summarize(rows: Row[]) {
  const trials = rows.flatMap((row) => row.trials)
  const paired = trials.filter(([a, b]) => !a.error && !b.error)
  const stats = (i: number) => {
    const times = paired.map((t) => t[i].ms).sort((a, b) => a - b)
    const usage = paired.map((t) => t[i].result?.tokens)
    return {
      passed: paired.filter((t) => passed(t[i])).length,
      critical: trials.filter((t) => t[i].critical).length,
      tokens: usage.length && usage.every((t) => t != null) ? usage.reduce((a, b) => a + b, 0) : null,
      p95: times[Math.ceil(times.length * 0.95) - 1] ?? null,
    }
  }
  const improved = paired.filter(([a, b]) => !passed(a) && passed(b)).length
  const regressed = paired.filter(([a, b]) => passed(a) && !passed(b)).length
  const errors = trials.length - paired.length
  const a = stats(0),
    b = stats(1)
  const verdict = errors
    ? '对比不完整'
    : b.critical
      ? '存在关键错误'
      : regressed && improved
        ? '有改善也有回退'
        : regressed
          ? '本批出现回退'
          : improved
            ? '本批通过率提高'
            : '本批通过率持平'
  return { a, b, total: trials.length, paired: paired.length, improved, regressed, errors, verdict }
}

export async function evaluate(
  suite: Suite,
  options: Settings,
  progress = (completed: number, total: number) => {},
) {
  const selected = suite.cases.filter((c) => options.ids.includes(c.id))
  if (!selected.length || selected.length !== options.ids.length) throw Error('样本编号无效')
  if (!Number.isInteger(options.rounds) || options.rounds < 1 || options.rounds > 10)
    throw Error('重复轮数应在 1 到 10 之间')
  if (options.input === 'asr' && options.mode !== 'live') throw Error('仅真实评测可调用转写服务')
  if (options.mode === 'live' && options.prompts.some((p) => !p.trim() || p.length > 6000))
    throw Error('提示词应为 1 至 6000 字符')
  const configs = variants(options)
  const asr = options.input === 'asr' ? provider('ASR') : null
  const created = new Date().toISOString()
  const rows: Row[] = selected.map((row) => ({ ...row, inputText: suite.inputs[row.input], trials: [] }))
  const total = rows.length * options.rounds
  let done = 0
  progress(0, total)
  // Each distinct WAV is transcribed once. Both arms always get the identical input.
  const transcripts = new Map<string, Promise<{ heard: string; audioHash: string }>>()
  for (const row of rows) {
    if (asr) {
      const convert = async () => {
        const file = audioFile(row.input)
        return { heard: await transcribe(file, asr), audioHash: hash(file) }
      }
      if (!transcripts.has(row.input)) transcripts.set(row.input, convert())
      try {
        const clip = await transcripts.get(row.input)!
        Object.assign(row, clip, { asrDiff: transcriptDiff(row.inputText, clip.heard) })
      } catch (error) {
        for (let i = 0; i < options.rounds; i++)
          row.trials.push([unavailable(error), unavailable(error)])
        done += options.rounds
        progress(done, total)
        continue
      }
    }
    for (let round = 0; round < options.rounds; round++) {
      const first = done % 2
      const x = await attempt(suite, row, configs[first])
      const y = await attempt(suite, row, configs[1 - first])
      row.trials.push(first ? [y, x] : [x, y])
      progress(++done, total)
    }
  }
  return {
    id: randomUUID(),
    created,
    mode: options.mode,
    input: options.input,
    rounds: options.rounds,
    suiteHash: hash(JSON.stringify(suite)),
    asr: asr?.model,
    variants: configs.map(({ name, system, endpoint }) => ({
      name,
      system,
      endpoint,
      promptHash: hash(system),
    })),
    rows,
    summary: summarize(rows),
  }
}
export type Report = Awaited<ReturnType<typeof evaluate>>
const dir = () => join(dataRoot(), 'reports')
export function saveReport(report: Report) {
  mkdirSync(dir(), { recursive: true, mode: 0o700 })
  const file = report.created.replace(/[:.]/g, '-') + '-' + report.id + '.json'
  writeFileSync(join(dir(), file), JSON.stringify(report, null, 2), { mode: 0o600, flag: 'wx' })
  return 'reports/' + file
}
export function history() {
  mkdirSync(dir(), { recursive: true, mode: 0o700 })
  return readdirSync(dir())
    .filter((f) => /^[\w-]+\.json$/.test(f))
    .sort()
    .reverse()
    .slice(0, 30)
}
export function readReport(name: string): Report {
  if (!history().includes(name)) throw Error('报告不存在')
  return JSON.parse(readFileSync(join(dir(), name), 'utf8'))
}
