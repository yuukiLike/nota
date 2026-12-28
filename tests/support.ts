import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { embedded, poolFor, migrate } from '../apps/api/postgres.ts'
import { createAPI, demoUsers } from '../apps/api/http.ts'
import { localModel, prompt } from '../packages/agent/index.ts'

export async function port() {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('没有可用端口')
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return address.port
}
export async function sandbox(web = false) {
  const dir = mkdtempSync(join(tmpdir(), 'nota-e2e-'))
  process.env.NOTA_LAB_DATA = dir
  const pg = await embedded(dir, await port())
  const pools = [poolFor(pg.connectionString), poolFor(pg.connectionString)]
  await migrate(pools[0])
  const engine = { name: '离线规则', model: localModel(), system: prompt('candidate') }
  const users = web ? demoUsers : { alice: 'demo-only-alice', bob: 'demo-only-bob' }
  const apps = pools.map((p) => createAPI(p, engine, users, web))
  const urls = await Promise.all(apps.map((app) => app.listen({ host: '127.0.0.1', port: 0 })))
  return {
    pools,
    urls,
    engine,
    close: async () => {
      await Promise.all(apps.map((a) => a.close()))
      await Promise.all(pools.map((p) => p.end()))
      await pg.stop()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
