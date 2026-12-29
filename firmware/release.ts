import { createHash, createPublicKey, verify } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { Board, DeviceInfo } from '../apps/bridge/serial.ts'

// NOTA/1 on the stock 8 MB layout always boots the USB-installed app in slot 0.
// A different partition layout or boot policy needs a new release format.
const format = 'nota-usb-app0-v1'
const version = z.string().regex(/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){2}$/)
const manifest = z.strictObject({
  format: z.literal(format),
  board: z.enum(['atoms3', 'atoms3r']),
  from: version,
  version,
  expires: z.iso.datetime(),
  size: z.number().int().min(24).max(0x330000),
  sha256: z.hash('sha256'),
})
type Manifest = z.infer<typeof manifest>

export function sha256(bytes: Buffer | string) {
  return createHash('sha256').update(bytes).digest('hex')
}

function validate(release: Manifest, board: Board) {
  if (release.board !== board) throw Error('发布板型不符')
  if (release.version.localeCompare(release.from, 'en', { numeric: true }) <= 0)
    throw Error('在线更新只允许升级到更高版本')
  if (Date.parse(release.expires) <= Date.now()) throw Error('发布清单已过期')
}

function checkImage(image: Buffer, release: Manifest) {
  if (image.length !== release.size || sha256(image) !== release.sha256)
    throw Error('固件大小或 SHA-256 不符')
  // ESP image header, ESP32-S3 chip ID and the strings used by the USB handshake.
  if (
    image[0] !== 0xe9 ||
    image.readUInt16LE(12) !== 9 ||
    !image.includes(release.board + '\0') ||
    !image.includes(release.version + '\0')
  )
    throw Error('固件镜像与目标设备或版本不符')
  return image
}

function filename(release: Manifest) {
  return `${release.board}-${release.version}-${release.sha256}.bin`
}

export function bundle(board: Board, from: string, target: string, image: Buffer, dir: string) {
  const release = manifest.parse({
    format,
    board,
    from,
    version: target,
    expires: new Date(Date.now() + 30 * 86400_000).toISOString(),
    size: image.length,
    sha256: sha256(image),
  })
  validate(release, board)
  checkImage(image, release)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, filename(release)), image, { flag: 'wx' })
  writeFileSync(join(dir, board + '.json'), JSON.stringify(release, null, 2) + '\n', { flag: 'wx' })
}

async function download(url: URL, limit: number) {
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30_000) })
  if (res.status !== 200 || !res.body) throw Error('固件下载失败，HTTP ' + res.status)
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of res.body) {
    bytes += chunk.length
    if (bytes > limit) throw Error('固件下载超过大小限制')
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

export async function getRelease(board: Board) {
  const { NOTA_FIRMWARE_URL: url, NOTA_FIRMWARE_PUBLIC_KEY: path } = process.env
  if (!url || !path) throw Error('请先配置固件发布目录和本机可信公钥，详见 docs/atoms.md')
  const base = new URL(url)
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash)
    throw Error('固件发布目录必须是无凭据和参数的 HTTPS 地址')
  if (!base.pathname.endsWith('/')) base.pathname += '/'
  const pem = readFileSync(path, 'utf8')
  if (!pem.startsWith('-----BEGIN PUBLIC KEY-----')) throw Error('需要 PEM 格式的公钥')
  const key = createPublicKey(pem)
  if (key.asymmetricKeyType !== 'ed25519') throw Error('需要 Ed25519 公钥')
  const raw = await download(new URL(board + '.json', base), 4096)
  const signature = await download(new URL(board + '.json.sig', base), 64)
  if (!verify(null, raw, key, signature)) throw Error('固件发布签名无效')
  const release = manifest.parse(JSON.parse(raw.toString('utf8')))
  validate(release, board)
  return {
    release,
    confirmation(device: DeviceInfo) {
      if (device.board !== board || device.version !== release.from)
        throw Error('设备版本不适用于本次更新，需要 ' + release.from)
      return sha256(device.id + ':' + sha256(raw))
    },
    async image() {
      const data = await download(new URL(filename(release), base), release.size)
      validate(release, board)
      return checkImage(data, release)
    },
  }
}
