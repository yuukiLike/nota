import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from '@nota/database'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { HttpError } from './ledger.ts'

type Channel = { cursor: string; waiters: Set<() => void> }
const query = z.object({ since: z.string().max(128).optional() }).strict()
const unavailable = () => new HttpError(503, '同步连接已中断，请重试')

function wait(channel: Channel, reply: FastifyReply) {
  return new Promise<void>((resolve) => {
    function wake() {
      clearTimeout(timer)
      channel.waiters.delete(wake)
      reply.raw.off('close', wake)
      resolve()
    }
    const timer = setTimeout(wake, 9_000)
    channel.waiters.add(wake)
    reply.raw.once('close', wake)
  })
}

export function registerEvents(
  app: FastifyInstance,
  pool: Pool,
  auth: (req: FastifyRequest) => Promise<string>,
) {
  const channels = new Map<string, Channel>()
  let connecting: Promise<void> | undefined
  let listener: PoolClient | undefined
  let closing = false

  function disconnect(client: PoolClient) {
    if (listener !== client) return
    listener = undefined
    client.release(true)
    // A new LISTEN may have missed commits. Invalidate every old cursor and
    // let clients reconnect and refresh from the ordinary authenticated API.
    for (const channel of channels.values()) {
      for (const wake of channel.waiters) wake()
    }
    channels.clear()
  }

  async function listen() {
    const client = await pool.connect()
    if (closing) {
      client.release()
      throw unavailable()
    }
    listener = client
    client.on('error', () => disconnect(client))
    client.on('end', () => disconnect(client))
    client.on('notification', ({ channel, payload }) => {
      if (listener !== client || channel !== 'nota_sync' || !payload) return
      const target = channels.get(payload)
      if (!target) return
      target.cursor = randomUUID()
      for (const wake of target.waiters) wake()
    })
    try {
      await client.query('LISTEN nota_sync')
    } catch (error) {
      disconnect(client)
      throw error
    }
  }

  app.addHook('preClose', async () => {
    closing = true
    if (listener) disconnect(listener)
  })

  async function subscribe(req: FastifyRequest, reply: FastifyReply) {
    const owner = await auth(req)
    if (closing) throw unavailable()
    if (!listener && !connecting) {
      connecting = listen().finally(() => {
        connecting = undefined
      })
    }
    await connecting
    if (!listener) throw unavailable()

    const channel = channels.get(owner) ?? { cursor: randomUUID(), waiters: new Set<() => void>() }
    channels.set(owner, channel)
    const active = () => channels.get(owner) === channel && !reply.raw.destroyed
    return async (since?: string) => {
      if (active() && channel.cursor === since) await wait(channel, reply)
      if (!active()) throw unavailable()
      // Capture before authentication so a concurrent commit wakes the next
      // read too. A deleted session or revoked phone must never get a sync.
      const cursor = channel.cursor
      if ((await auth(req)) !== owner) throw new HttpError(401, '请重新登录')
      if (!active()) throw unavailable()
      return cursor
    }
  }

  app.get('/api/nota/changes', { exposeHeadRoute: false }, async (req, reply) => {
    const { since } = query.parse(req.query)
    const next = await subscribe(req, reply)
    return { cursor: await next(since) }
  })

  app.get('/api/nota/events', { exposeHeadRoute: false }, async (req, reply) => {
    const next = await subscribe(req, reply)
    let cursor = await next()
    reply.type('text/event-stream; charset=utf-8').header('X-Accel-Buffering', 'no')
    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) reply.raw.setHeader(name, value)
    }
    reply.hijack()
    reply.raw.write('data: ready\n\n')
    try {
      for (;;) {
        const current = await next(cursor)
        if (!reply.raw.write(current === cursor ? ': keep-alive\n\n' : 'data: sync\n\n')) break
        cursor = current
      }
    } catch (error) {
      // Headers have already been sent. EventSource reauthenticates on reconnect.
      if (!(error instanceof HttpError)) req.log.error('同步连接校验失败')
    } finally {
      reply.raw.end()
    }
  })
}
