import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { firmware } from '../firmware/cli.ts'
import { bundle, getRelease, sha256 } from '../firmware/release.ts'

const device = { board: 'atoms3r', version: '1.9.0', id: 'a'.repeat(32) } as const
const target = '1.10.0'
const args = ['update', device.board, '/dev/mock']

function channel(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'nota-release-'))
  const env = process.env
  process.env = {
    ...env,
    NOTA_FIRMWARE_URL: 'https://updates.invalid/stable',
    NOTA_FIRMWARE_PUBLIC_KEY: join(dir, 'public.pem'),
  }
  t.after(() => {
    process.env = env
    rmSync(dir, { recursive: true, force: true })
  })
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  writeFileSync(process.env.NOTA_FIRMWARE_PUBLIC_KEY!, publicKey.export({ format: 'pem', type: 'spki' }))
  const image = Buffer.alloc(512)
  image[0] = 0xe9
  image.writeUInt16LE(9, 12)
  image.write(device.board + '\0' + target + '\0', 64)
  bundle(device.board, device.version, target, image, dir)
  const name = device.board + '.json'
  const original = readFileSync(join(dir, name))
  const binary = `${device.board}-${target}-${sha256(image)}.bin`
  const files = new Map<string, Buffer>([[binary, readFileSync(join(dir, binary))]])
  function publish(changes?: object) {
    const raw = changes
      ? Buffer.from(JSON.stringify({ ...JSON.parse(original.toString()), ...changes }))
      : original
    files.set(name, raw)
    files.set(name + '.sig', sign(null, raw, privateKey))
  }
  publish()
  let downloads = 0
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(init.redirect, 'error')
    assert.equal(url.origin, 'https://updates.invalid')
    assert.ok(url.pathname.startsWith('/stable/'))
    if (url.pathname.endsWith('.bin')) downloads++
    const data = files.get(url.pathname.slice('/stable/'.length))
    return data ? new Response(Uint8Array.from(data)) : new Response(null, { status: 404 })
  })
  let code = ''
  t.mock.method(console, 'log', (...values: unknown[]) => {
    if (String(values[0]).endsWith('--confirm')) code = String(values[1])
  })
  const writes: Buffer[] = []
  const io = {
    listDevices: async () => [args[2]],
    probeDevice: async () => device,
    pio: () => assert.fail('在线升级不应重新编译'),
    afterUpload: async () => ({ ...device, version: target }),
  }
  const online = {
    getRelease,
    prepare: () => {},
    writeImage(port: string, data: Buffer) {
      assert.equal(port, args[2])
      writes.push(data)
    },
  }
  const run = (command: string[], overrides: Partial<Parameters<typeof firmware>[1]> = {}) =>
    firmware(command, { ...io, ...overrides }, online)
  return {
    image,
    writes,
    publish,
    files,
    name,
    binary,
    run,
    confirm: () => [...args, '--confirm', code],
    downloads: () => downloads,
  }
}

test('固件发布 · 查询和预检不下载镜像，明确确认后只写核验过的版本', async (t) => {
  const c = channel(t)
  await c.run(['check', device.board])
  await c.run(args)
  assert.equal(c.downloads(), 0)
  assert.deepEqual(c.writes, [])
  await assert.rejects(c.run([...args, '--confirm']), /pnpm firmware/)
  await c.run(c.confirm())
  assert.equal(c.downloads(), 1)
  assert.deepEqual(c.writes, [c.image])
  await c.run(c.confirm(), { probeDevice: async () => ({ ...device, version: target }) })
  assert.equal(c.writes.length, 1)
})

test('固件发布 · 拒绝非 HTTPS、无效签名、过期、错板、变更布局、降级和不兼容来源', async (t) => {
  const c = channel(t)
  const url = process.env.NOTA_FIRMWARE_URL
  process.env.NOTA_FIRMWARE_URL = 'http://updates.invalid/'
  await assert.rejects(c.run(args), /HTTPS/)
  process.env.NOTA_FIRMWARE_URL = url
  c.files.set(c.name, Buffer.from('unsigned'))
  await assert.rejects(c.run(args), /签名/)
  c.publish({ expires: '2020-01-01T00:00:00Z' })
  await assert.rejects(c.run(args), /过期/)
  c.publish({ board: 'atoms3' })
  await assert.rejects(c.run(args), /板型/)
  c.publish({ format: 'another-layout' })
  await assert.rejects(c.run(args), /format/)
  c.publish({ version: '1.8.0' })
  await assert.rejects(c.run(args), /更高版本/)
  c.publish({ from: '1.8.0' })
  await assert.rejects(c.run(args), /不适用/)
  assert.equal(c.downloads(), 0)
  assert.deepEqual(c.writes, [])
})

test('固件发布 · 预检后清单、设备或镜像变化以及断线均禁止写入', async (t) => {
  const c = channel(t)
  await c.run(args)
  const confirm = c.confirm()
  c.publish({ version: '1.11.0' })
  await assert.rejects(c.run(confirm), /预检不符/)
  c.publish()
  const swapped = { ...device, id: 'b'.repeat(32) }
  await assert.rejects(c.run(confirm, { probeDevice: async () => swapped }), /预检不符/)
  let probes = 0
  await assert.rejects(
    c.run(confirm, { probeDevice: async () => (probes++ ? swapped : device) }),
    /设备发生变化/,
  )
  let lists = 0
  await assert.rejects(c.run(confirm, { listDevices: async () => (lists++ ? [] : [args[2]]) }), /断开/)
  c.files.set(c.binary, Buffer.alloc(c.image.length + 1))
  await assert.rejects(c.run(confirm), /大小限制/)
  c.files.set(c.binary, Buffer.alloc(c.image.length))
  await assert.rejects(c.run(confirm), /SHA-256/)
  c.files.delete(c.binary)
  await assert.rejects(c.run(confirm), /404/)
  assert.deepEqual(c.writes, [])
})

test('固件发布 · 重启后未读回目标版本或设备标识发生变化均不能报成功', async (t) => {
  const c = channel(t)
  await c.run(args)
  await assert.rejects(c.run(c.confirm(), { afterUpload: async () => device }), /版本不符/)
  await assert.rejects(
    c.run(c.confirm(), {
      afterUpload: async () => ({ ...device, version: target, id: 'b'.repeat(32) }),
    }),
    /标识变化/,
  )
  assert.equal(c.writes.length, 2)
})
