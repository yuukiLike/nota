import { z } from 'zod'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { validWav } from '@nota/speech/audio'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { quantity, type Suite } from './suite.ts'

export const dataRoot = () =>
  process.env.NOTA_LAB_DATA || fileURLToPath(new URL('../../', import.meta.url))
const directory = () => join(dataRoot(), 'fixtures/private')
const idFormat = /^local-[a-f0-9-]{36}$/
export const privateSample = z
  .object({
    name: z.string().trim().min(1).max(64),
    text: z.string().trim().min(1).max(2000),
    action: z.enum(['note', 'draft', 'search', 'search+draft', 'clarify']),
    history: z.string().trim().max(2000),
    quantity: z
      .string()
      .trim()
      .pipe(z.union([quantity, z.literal('')])),
    contains: z.array(z.string().trim().min(1).max(80)).max(30),
    forbid: z.array(z.string().trim().min(1).max(80)).max(30),
    wav: z
      .string()
      .max(430000)
      .refine((w) => validWav(Buffer.from(w, 'base64'))),
  })
  .strict()
  .refine((s) => s.action.startsWith('search') === !!s.history)
type PrivateSample = z.infer<typeof privateSample>
export function addSample(data: PrivateSample) {
  const id = 'local-' + randomUUID()
  mkdirSync(directory(), { recursive: true, mode: 0o700 })
  writeFileSync(join(directory(), id + '.json'), JSON.stringify(data), { mode: 0o600, flag: 'wx' })
  return id
}
export function removeSample(id: string) {
  if (!idFormat.test(id)) return false
  const path = join(directory(), id + '.json')
  if (!existsSync(path)) return false
  unlinkSync(path)
  return true
}
function get(id: string) {
  if (!idFormat.test(id)) throw Error('样本编号格式错误')
  return privateSample.parse(JSON.parse(readFileSync(join(directory(), id + '.json'), 'utf8')))
}
export function withLocal(suite: Suite) {
  if (!existsSync(directory())) return suite
  for (const file of readdirSync(directory()).sort()) {
    if (!file.endsWith('.json')) continue
    const id = file.slice(0, -5)
    const item = get(id)
    suite.inputs[id] = item.text
    const source = item.history ? id : undefined
    if (source) suite.notes[source] = { text: item.history, otherUser: false, verified: true }
    suite.cases.push({
      id,
      name: item.name,
      input: id,
      history: source ? [source] : [],
      expect: {
        action: item.action,
        source,
        quantity: item.quantity || undefined,
        contains: item.contains,
        forbid: item.forbid,
      },
    })
  }
  return suite
}
export function audioFile(name: string) {
  if (idFormat.test(name)) return Buffer.from(get(name).wav, 'base64')
  if (!/^[\w-]+$/.test(name)) throw Error('录音名称格式错误')
  return readFileSync(new URL('../../fixtures/audio/' + name + '.wav', import.meta.url))
}
