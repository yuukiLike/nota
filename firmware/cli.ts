import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  type Board,
  type DeviceInfo,
  HandshakeTimeout,
  listDevices,
  probeDevice,
} from '../apps/bridge/serial.ts'

const help = `pnpm firmware build [atoms3|atoms3r]
pnpm firmware info <port>
pnpm firmware verify <board> <port>
pnpm firmware install <board> <port> [--confirm]    首次写入或救援
pnpm firmware upgrade <board> <port> [--confirm]    需要现有 Nota 握手
pnpm firmware rollback <board> <port> [--confirm]   在可信的旧版源码目录执行
先停止桥接程序。写入命令默认仅预检，--confirm 将覆盖目标设备上的固件。`

const version = readFileSync(new URL('./src/version.h', import.meta.url), 'utf8').match(
  /^#define NOTA_VERSION "(\d{1,3}\.\d{1,3}\.\d{1,3})"$/m,
)?.[1]
if (!version) throw Error('未找到固件版本')

function pio(board: Board, path?: string) {
  const args = ['run', '-e', board]
  if (path) args.push('-t', 'upload', '--upload-port', path)
  const options = { cwd: import.meta.dirname, stdio: 'inherit' } as const
  let result = spawnSync('uvx', ['--from', 'platformio==6.1.18', 'pio', ...args], options)
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT')
    result = spawnSync('pio', args, options)
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT')
    throw Error('请先安装 uv 或 PlatformIO Core')
  if (result.error || result.status !== 0) throw Error('PlatformIO 执行失败，请查看上方日志')
  const binary = readFileSync(new URL('./.pio/build/' + board + '/firmware.bin', import.meta.url))
  console.log(board, version, 'firmware.bin SHA-256', createHash('sha256').update(binary).digest('hex'))
}

function verify(info: DeviceInfo, board: Board, id?: string) {
  if (info.board !== board) throw Error('板型不符，检测到 ' + info.board)
  if (id && id !== info.id) throw Error('设备标识变化，请检查接线和配对状态')
  if (info.version !== version) throw Error('固件版本不符，检测到 ' + info.version)
  console.log('核验通过', board, info.version, '…' + info.id.slice(-6))
}

async function afterUpload(path: string) {
  for (let attempt = 0; attempt < 10; attempt++) {
    await sleep(1000)
    if ((await listDevices()).includes(path)) return probeDevice(path)
  }
  throw Error('未检测到重启后的设备，请按复位键，重新列出串口后执行 verify')
}

export async function firmware(args: string[], io = { listDevices, probeDevice, pio, afterUpload }) {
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
  if (action === 'verify' && args.length === 3) return verify(await io.probeDevice(path), board)
  if (
    !['install', 'upgrade', 'rollback'].includes(action) ||
    !path ||
    !(args.length === 3 || (args.length === 4 && flag === '--confirm'))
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

  if (previous) {
    if (previous.board !== board) throw Error('板型不符，检测到 ' + previous.board)
    const change = version!.localeCompare(previous.version, 'en', { numeric: true })
    if (change < 0 && action !== 'rollback') throw Error('降级必须明确使用 rollback')
    if (change >= 0 && action === 'rollback') throw Error('回退目标必须是更早的版本')
    if (change === 0 && action === 'upgrade') return verify(previous, board)
  }
  console.log(board, path, previous?.version ?? '未知版本', '→', version)
  if (!flag) return console.log('预检结束，未写入。确认型号、设备和版本后追加 --confirm')
  io.pio(board)
  // A first build can take minutes. Recheck before handing the port to esptool.
  if (!(await io.listDevices()).includes(path)) throw Error('设备已断开')
  if (previous) {
    const current = await io.probeDevice(path)
    if (current.id !== previous.id || current.board !== board || current.version !== previous.version)
      throw Error('预检后设备发生变化，已停止写入')
  }
  io.pio(board, path)
  verify(await io.afterUpload(path), board, previous?.id)
}

if (import.meta.main) {
  firmware(process.argv.slice(2)).catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
