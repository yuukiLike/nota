import fastify from 'fastify'
import serve from '@fastify/static'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { z } from 'zod'
import { provider } from '@nota/agent'
import {
  defaults,
  evaluate,
  audioFile,
  withLocal,
  addSample,
  removeSample,
  privateSample,
  history,
  loadSuite,
  readReport,
  saveReport,
} from '@nota/evals'

const settings = z
  .object({
    mode: z.enum(['offline', 'live']),
    input: z.enum(['reference', 'asr']),
    ids: z.array(z.string()).min(1).max(100),
    rounds: z.number().int().min(1).max(10),
    prompts: z.tuple([z.string().trim().min(1).max(6000), z.string().trim().min(1).max(6000)]),
  })
  .strict()
export function createLab(live = process.env.NOTA_LAB_LIVE === '1') {
  const app = fastify()
  let suite = withLocal(loadSuite())
  let active = false
  let progress: { done: number; total: number; report?: string; error?: string } = { done: 0, total: 0 }
  function configured(key: 'A' | 'B' | 'ASR') {
    if (!live) return null
    try {
      return provider(key).model
    } catch {
      return null
    }
  }
  app.addHook('onRequest', async (req, reply) => {
    const { host, origin } = req.headers
    if (
      !host ||
      !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) ||
      (origin && origin !== 'http://' + host) ||
      req.headers['sec-fetch-site'] === 'cross-site'
    )
      return reply.code(403).send({ error: '请使用本地评测台' })
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store')
  })
  app.get('/api/lab', async () => ({
    suite,
    defaults: defaults(suite),
    models: [configured('A'), configured('B')],
    asr: configured('ASR'),
    history: history(),
  }))
  app.post('/api/samples', async (req, reply) => {
    const sample = privateSample.safeParse(req.body)
    if (!sample.success || suite.cases.length >= 100)
      return reply.code(400).send({ error: '请检查录音、原话和标注，样本上限 100 条' })
    const id = addSample(sample.data)
    suite = withLocal(loadSuite())
    return { id }
  })
  app.delete('/api/samples/:id', async (req, reply) => {
    if (active) return reply.code(409).send({ error: '评测运行中，请稍后移除' })
    if (!removeSample((req.params as { id: string }).id))
      return reply.code(404).send({ error: '找不到自定义样本' })
    suite = withLocal(loadSuite())
    return { ok: true }
  })
  app.get('/api/audio/:input', async (req, reply) => {
    const { input } = req.params as { input: string }
    if (!Object.hasOwn(suite.inputs, input)) return reply.code(404).send({ error: '样本不存在' })
    return reply.type('audio/wav').send(audioFile(input))
  })
  app.get('/api/reports/:name', async (req, reply) => {
    const { name } = req.params as { name: string }
    if (!history().includes(name)) return reply.code(404).send({ error: '找不到报告' })
    return readReport(name)
  })
  app.get('/api/progress', async () => ({ ...progress, active }))
  app.post('/api/evaluate', async (req, reply) => {
    if (active) return reply.code(409).send({ error: '已有评测运行中' })
    const parsed = settings.safeParse(req.body)
    if (!parsed.success) return reply.code(400).send({ error: '请检查样本、轮数和提示词' })
    const config = parsed.data
    if (
      (config.mode === 'live' && (!configured('A') || !configured('B'))) ||
      (config.input === 'asr' && (!configured('ASR') || config.mode !== 'live'))
    ) {
      return reply.code(403).send({ error: '请先启用并配置对应的模型服务' })
    }
    active = true
    evaluate(suite, config, (done, total) => {
      progress = { done, total }
    })
      .then((report) => {
        progress.report = saveReport(report).split('/').pop()
      })
      .catch(() => {
        progress.error = '评测未完成，请检查样本和服务配置'
      })
      .finally(() => {
        active = false
      })
    return reply.code(202).send({ ok: true })
  })
  app.register(serve, { root: fileURLToPath(new URL('dist/', import.meta.url)) })
  return app
}
export async function startLab() {
  const app = createLab()
  const url = await app.listen({ port: Number(process.env.NOTA_LAB_PORT || 3002), host: '127.0.0.1' })
  console.log('Nota Lab   ' + url)
  return app
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await startLab()
