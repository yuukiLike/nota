import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { bundle, getRelease, sha256 } from './release.ts'
import {
  type Board,
  type DeviceInfo,
  HandshakeTimeout,
  listDevices,
  probeDevice,
} from '../apps/bridge/serial.ts'

const help = `pnpm firmware build [atoms3|atoms3r]
pnpm firmware bundle <board> <from-version> <dir>   生成待签名的升级包
pnpm firmware check <board>                         核验在线发布版本
pnpm firmware update <board> <port> [--confirm <预检码>]  在线获取，USB 写入
pnpm firmware info <port>
pnpm firmware verify <board> <port>
pnpm firmware install <board> <port> [--confirm]    首次写入或救援
pnpm firmware upgrade <board> <port> [--confirm]    需要现有 Nota 握手
pnpm firmware rollback <board> <port> [--confirm]   在可信的旧版源码目录执行
先停止桥接程序。写入命令默认仅预检，--confirm 将覆盖目标设备上的固件。`

const version =
  readFileSync(new URL('./src/version.h', import.meta.url), 'utf8').match(
    /^#define NOTA_VERSION "(\d{1,3}\.\d{1,3}\.\d{1,3})"$/m,
  )?.[1] ?? ''
if (!version) throw Error('未找到固件版本')

function runTool(...args: string[]) {
  const result = spawnSync('uv', ['run', '--locked', ...args], {
    cwd: import.meta.dirname,
    stdio: 'inherit',
  })
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT')
    throw Error('请先安装 uv，详见 docs/atoms.md')
  if (result.error || result.status !== 0) throw Error(args[0] + ' 执行失败，请查看上方日志')
}

function pio(board: Board, path?: string) {
  const args = ['run', '-e', board]
  if (path) args.push('-t', 'upload', '--upload-port', path)
  runTool('pio', ...args)
  const binary = readFileSync(new URL('./.pio/build/' + board + '/firmware.bin', import.meta.url))
  console.log(board, version, 'firmware.bin SHA-256', sha256(binary))
  return binary
}

function writeImage(path: string, image: Buffer) {
  const dir = mkdtempSync(join(tmpdir(), 'nota-update-'))
  try {
    const file = join(dir, 'firmware.bin')
    writeFileSync(file, image, { flag: 'wx', mode: 0o600 })
    runTool('python', 'flash.py', '--confirmed-app', path, file, sha256(image))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function verify(info: DeviceInfo, board: Board, id?: string, target = version) {
  if (info.board !== board) throw Error('板型不符，检测到 ' + info.board)
  if (id && id !== info.id) throw Error('设备标识变化，请检查接线和配对状态')
  if (info.version !== target) throw Error('固件版本不符，检测到 ' + info.version)
  console.log('核验通过', board, info.version, '…' + info.id.slice(-6))
}

async function afterUpload(path: string, online: boolean) {
  for (let attempt = 0; attempt < 10; attempt++) {
    await sleep(1000)
    if ((await listDevices()).includes(path)) return probeDevice(path)
  }
  const check = online ? '不带 --confirm 的 update 预检' : 'verify'
  throw Error('未检测到重启后的设备，请按复位键，重新列出串口后执行 ' + check)
}

export async function firmware(
  args: string[],
  io: {
    listDevices: typeof listDevices
    probeDevice: typeof probeDevice
    pio: (board: Board, path?: string) => Buffer | void
    afterUpload: typeof afterUpload
  } = { listDevices, probeDevice, pio, afterUpload },
  online = { getRelease, writeImage, prepare: () => runTool('python', '-m', 'esptool', 'version') },
) {
  const [action, board, path, flag] = args
  if (!args.length || action === '--help') return console.log(help)
  if (action === 'build' && !board) {
    io.pio('atoms3')
    io.pio('atoms3r')
    return
  }
  if (action === 'info' && args.length === 2) {
    const info = await io.probeDevice(board)
    console.log(info.board, info.version, '…' + info.id.slice(-6))
    return
  }
  if (board !== 'atoms3' && board !== 'atoms3r') throw Error(help)
  if (action === 'build' && args.length === 2) return io.pio(board)
  if (action === 'bundle' && args.length === 4 && path && flag) {
    const image = io.pio(board)
    if (!image) throw Error('未找到构建产物')
    bundle(board, path, version, image, flag)
    return console.log('升级包已生成，请离线签名后再发布', flag)
  }
  if (action === 'check' && args.length === 2) {
    const { release } = await online.getRelease(board)
    return console.log(board, release.from, '→', release.version, '有效期至', release.expires)
  }
  if (action === 'verify' && args.length === 3) return verify(await io.probeDevice(path), board)
  if (
    !['install', 'upgrade', 'rollback', 'update'].includes(action) ||
    !path ||
    !(args.length === 3 || (args.length === (action === 'update' ? 5 : 4) && flag === '--confirm'))
  )
    throw Error(help)
  if (!(await io.listDevices()).includes(path)) throw Error('请用 pnpm bridge --list 确认 ESP 串口')

  let previous: DeviceInfo | undefined
  try {
    previous = await io.probeDevice(path)
  } catch (error) {
    if (action !== 'install' || !(error instanceof HandshakeTimeout)) throw error
    console.warn('没有 Nota 应答，无法自动识别板型。请按实物核对型号与端口，确认已备份原固件和数据。')
  }

  if (previous && previous.board !== board) throw Error('板型不符，检测到 ' + previous.board)
  let target = version
  let image: Buffer | undefined
  if (action === 'update') {
    if (!previous) throw Error('在线更新需要 Nota 设备应答')
    const channel = await online.getRelease(board)
    target = channel.release.version
    if (previous.version === target) return verify(previous, board, previous.id, target)
    const code = channel.confirmation(previous)
    console.log(board, '…' + previous.id.slice(-6), previous.version, '→', target)
    if (!flag) return console.log('签名核验通过，未写入。确认备份和供电后追加 --confirm', code)
    if (args[4] !== code) throw Error('设备或发布清单与预检不符，请重新预检')
    online.prepare()
    image = await channel.image()
  } else if (previous) {
    const change = version.localeCompare(previous.version, 'en', { numeric: true })
    if (change < 0 && action !== 'rollback') throw Error('降级必须明确使用 rollback')
    if (change >= 0 && action === 'rollback') throw Error('回退目标必须是更早的版本')
    if (change === 0 && action === 'upgrade') return verify(previous, board)
  }
  if (!image) console.log(board, path, previous?.version ?? '未知版本', '→', target)
  if (!flag) return console.log('预检结束，未写入。确认型号、设备和版本后追加 --confirm')
  if (!image) io.pio(board)
  // A first build can take minutes. Recheck before handing the port to esptool.
  if (!(await io.listDevices()).includes(path)) throw Error('设备已断开')
  if (previous) {
    const current = await io.probeDevice(path)
    if (current.id !== previous.id || current.board !== board || current.version !== previous.version)
      throw Error('预检后设备发生变化，已停止写入')
  }
  if (image) online.writeImage(path, image)
  else io.pio(board, path)
  verify(await io.afterUpload(path, !!image), board, previous?.id, target)
}

if (import.meta.main) {
  firmware(process.argv.slice(2)).catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
