import { localModel, chatModel, prompt, provider, transcribe } from '@nota/agent'
import { startLab } from '@nota/lab'
import { openDatabase, poolFor, migrate } from '@nota/database'
import { worker, type Engine } from './worker.ts'
import { localAsr } from '@nota/speech/asr'
import { localVoice } from '@nota/speech/voice'
import { accounts, createAPI } from './http.ts'

const users = accounts()
const config = process.env.NOTA_LIVE === '1' ? provider('B') : null
const offlineSpeech = process.env.NOTA_LOCAL_ASR === '1'
const engine: Engine = {
  name: config?.model ?? '离线规则',
  model: config ? chatModel(config) : localModel(),
  system: prompt('candidate'),
  live: !!config,
  localAsr: offlineSpeech,
  asr: offlineSpeech
    ? localAsr()
    : config && process.env.NOTA_ASR_URL && provider('ASR')
      ? transcribe
      : undefined,
}
const publicUrl = process.env.NOTA_MOBILE_ORIGIN || undefined
const voice = process.env.NOTA_VOICE === '1' ? localVoice() : undefined
const db = await openDatabase()
const pool = poolFor(db.connectionString)
const api = createAPI(pool, engine, users, true, { voice, publicUrl })
let mobile: ReturnType<typeof createAPI> | undefined
let stopWorker: ReturnType<typeof worker> | undefined
let lab: Awaited<ReturnType<typeof startLab>> | undefined
let closing = false
async function close() {
  if (closing) return
  closing = true
  await Promise.all([lab?.close(), api.close(), mobile?.close(), stopWorker?.()])
  await pool.end()
  await db.stop()
}
try {
  await migrate(pool)
  const url = await api.listen({ port: Number(process.env.NOTA_PORT || 3000), host: '127.0.0.1' })
  console.log('Nota       ' + url + '  ·  ' + engine.name)
  if (publicUrl) {
    mobile = createAPI(pool, engine, users, false, { mobileOrigin: publicUrl })
    const proxy = await mobile.listen({
      port: Number(process.env.NOTA_MOBILE_PORT || 3003),
      host: '127.0.0.1',
    })
    console.log('手机 TLS 代理上游  ' + proxy + '  ·  ' + publicUrl)
  }
  stopWorker = worker(pool, engine)
  if (process.env.NOTA_SKIP_LAB !== '1') lab = await startLab()
  process.once('SIGINT', close)
  process.once('SIGTERM', close)
} catch (e) {
  await close()
  throw e
}
