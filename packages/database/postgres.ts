import pg, { type Pool, type PoolClient } from 'pg'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export type { Pool, PoolClient } from 'pg'

export function poolFor(connectionString: string) {
  const pool = new pg.Pool({ connectionString, max: 12, connectionTimeoutMillis: 8000 })
  // pg-pool can still receive an idle socket close during embedded PG shutdown.
  pool.on('error', (err: NodeJS.ErrnoException) => {
    if (!pool.ending || err.code !== '57P01') console.error('PostgreSQL 空闲连接中断', err.code)
  })
  return pool
}

export async function embedded(dir: string, port: number) {
  const { default: Postgres } = await import('embedded-postgres')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const pwd = join(dir, 'password')
  if (!existsSync(pwd)) writeFileSync(pwd, randomBytes(24).toString('hex'), { mode: 0o600, flag: 'wx' })
  const password = readFileSync(pwd, 'utf8')
  const databaseDir = join(dir, 'pg')
  const server = new Postgres({
    databaseDir,
    user: 'nota',
    password,
    port,
    persistent: true,
    authMethod: 'scram-sha-256',
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: ['-h', '127.0.0.1', '-k', ''],
    onLog: () => {},
    onError: () => console.error('PostgreSQL 服务异常'),
  })
  if (!existsSync(join(databaseDir, 'PG_VERSION'))) await server.initialise()
  await server.start().catch(() => {
    throw Error('PostgreSQL 启动失败，请检查端口 ' + port + ' 和数据目录')
  })
  return {
    connectionString: 'postgres://nota:' + password + '@127.0.0.1:' + port + '/postgres',
    stop: () => server.stop(),
  }
}
export async function openDatabase() {
  const connectionString = process.env.NOTA_DATABASE_URL
  if (connectionString) return { connectionString, stop: async () => {} }
  return embedded(
    process.env.NOTA_PG_DIR?.trim() || fileURLToPath(new URL('../../.nota/', import.meta.url)),
    Number(process.env.NOTA_PG_PORT || 55437),
  )
}

export async function migrate(pool: Pool) {
  const schema = readFileSync(new URL('schema.sql', import.meta.url), 'utf8')
  const events = readFileSync(new URL('events.sql', import.meta.url), 'utf8')
  await transaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(773615335)')
    await client.query(schema)
    await client.query(events)
  })
}
export async function transaction<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const outcome = await fn(client)
    await client.query('COMMIT')
    return outcome
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}
