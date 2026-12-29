import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { accounts, checkProxyOrigins, demoUsers } from '../apps/api/http.ts'
import { bridgeUrl } from '../apps/bridge/server.ts'
import { localAsr } from '@nota/speech/asr'
import { localVoice, voiceKey, voiceModel } from '@nota/speech/voice'
import { listDevices } from '../apps/bridge/serial.ts'
import { provider } from '@nota/agent'

const installed = (name: string, flag = '--version') =>
  spawnSync(name, [flag], { stdio: 'ignore', timeout: 3000 }).status === 0
const env = process.env
function report(name: string, value: string) {
  console.log(name.padEnd(14), value)
}
function fail(name: string, hint: string) {
  report(name, '× ' + hint)
  process.exitCode = 1
}
console.log('Nota 本机检查 · 不录音、不刷写、不连接模型服务')
try {
  report(
    '账号',
    accounts() === demoUsers ? '本地体验 · 处理个人数据前运行 pnpm setup:local' : '独立账号',
  )
} catch (e) {
  fail('账号', (e as Error).message)
}
for (const [type, live] of [
  ['A', env.NOTA_LAB_LIVE === '1'],
  ['B', env.NOTA_LIVE === '1' || env.NOTA_LAB_LIVE === '1'],
] as const) {
  try {
    provider(type)
    report(type, live ? '已配置 · 真实模式' : '已配置 · 在线开关关闭')
  } catch (e) {
    if (live) fail(type, (e as Error).message)
    else report(type, '离线规则')
  }
}
try {
  if (env.NOTA_LOCAL_ASR === '1') {
    localAsr()
    report('转写', '电脑本地 · pnpm asr:check 验证推理')
  } else if (env.NOTA_LIVE === '1' && env.NOTA_ASR_URL) {
    provider('ASR')
    report('转写', '已配置外部服务')
  } else report('转写', '手填原话 · 可选 pnpm asr:setup')
} catch (e) {
  fail('转写', (e as Error).message)
}
report('Suno', '按需授权 · pnpm suno connect')
report('固件构建', installed('uv') ? '可用 · pnpm firmware build' : '可选 · 需要 uv')
report(
  '电脑麦克风',
  process.platform === 'darwin' && installed('ffmpeg', '-version')
    ? '已找到 FFmpeg · 首次录音请允许终端使用麦克风'
    : '可选 · 需要 macOS 和 FFmpeg',
)
try {
  const devices = await listDevices()
  report(
    'ESP USB',
    devices.length
      ? devices.length + ' 个候选 · pnpm bridge --list'
      : '未检测到 · 可用 pnpm bridge --sample',
  )
} catch {
  report('ESP USB', '无法列出串口，请检查 serialport 依赖')
}
if (env.NOTA_VOICE === '1') {
  try {
    localVoice()
    report('本地声纹', '已启用 · pnpm voice:check 验证推理')
  } catch {
    fail('本地声纹', '请运行 pnpm voice:setup 并检查模型与密钥')
  }
} else
  report(
    '本地声纹',
    existsSync(voiceModel) && existsSync(voiceKey) ? '已安装 · 默认关闭' : '可选 · pnpm voice:setup',
  )
try {
  checkProxyOrigins(env.NOTA_MOBILE_ORIGIN || undefined, env.NOTA_BRIDGE_ORIGIN || undefined)
  const proxy = '已配置 · 请检查同机 HTTPS 反向代理'
  report('手机入口', env.NOTA_MOBILE_ORIGIN ? proxy : '本机模拟器或 Android USB · pnpm mobile')
  report('远程 ATOM 入口', env.NOTA_BRIDGE_ORIGIN ? proxy : '未启用')
  bridgeUrl()
  report('硬件桥接', env.NOTA_BRIDGE_URL ? '连接远程 Nota' : '连接本机 Nota')
} catch (e) {
  fail('设备接入', (e as Error).message)
}
console.log('运行 pnpm smoke 可做一次隔离测试。')
