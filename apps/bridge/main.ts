import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { createInterface } from 'node:readline/promises'
import { ApiError, NotaClient, pairBoard, type Connection } from '@nota/client'
import { listDevices, openDevice, type DeviceInfo, type Device } from './serial.ts'
import { capture, type Capture } from './record.ts'

const root = new URL('../../.nota/bridge/', import.meta.url)
const base = 'http://127.0.0.1:' + Number(process.env.NOTA_PORT || 3000)

async function pairing(info: DeviceInfo, renew: boolean, ask: (label: string) => Promise<string>) {
  const file = new URL(info.id + '.json', root)
  if (existsSync(file) && !renew) {
    const record = JSON.parse(readFileSync(file, 'utf8')) as Connection & { version: string }
    if (record.url === base) {
      const client = new NotaClient(record)
      try {
        const profile = await client.device()
        if (profile.kind === 'atom' && record.version === info.version) return client
        console.log('固件或设备已更换，请重新配对。')
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 401)) throw e
        console.log('原连接已失效。')
      }
    }
  }
  console.log('在电脑 Nota 的「账户设置 → 设备与声纹」点击「连接 ATOM」。')
  const code = await ask('核对设备标识末六位后，输入一次性配对码  ')
  const connection = await pairBoard(base, code, info)
  const tmp = new URL(randomUUID() + '.tmp', root)
  writeFileSync(tmp, JSON.stringify({ ...connection, version: info.version }), {
    flag: 'wx',
    mode: 0o600,
  })
  renameSync(tmp, file)
  return new NotaClient(connection)
}

async function main() {
  const { values } = parseArgs({
    options: {
      list: { type: 'boolean' },
      sample: { type: 'boolean' },
      port: { type: 'string' },
      pair: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  })
  if (values.help) return console.log('pnpm bridge [--list | --sample | --port <串口>] [--pair]')
  const ports = values.sample ? [] : await listDevices()
  if (values.list) return console.log(ports.join('\n') || '没有找到 ESP USB 串口')
  const path = values.port || (ports.length === 1 ? ports[0] : undefined)
  if (!values.sample && !path)
    throw Error('需要一块 ATOM，请用 pnpm bridge --list 查看并通过 --port 选择，或使用 --sample')
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const term = createInterface({ input: process.stdin, output: process.stdout, historySize: 0 })
  const controller = new AbortController()
  let device: Device | undefined
  let mic: Capture | undefined
  let busy = false
  const done = new Promise<void>((resolve) =>
    controller.signal.addEventListener('abort', () => resolve(), { once: true }),
  )
  const close = () => {
    controller.abort()
    mic?.cancel()
    term.close()
  }
  term.once('SIGINT', close)
  term.once('close', close)
  process.once('SIGTERM', close)
  process.once('SIGINT', close)
  const ask = (label: string) => term.question(label, { signal: controller.signal })
  let client: NotaClient
  let asr: boolean
  let localAsr: boolean
  async function submit(wav: Buffer, sample?: string) {
    let text = sample ?? ''
    if (sample || (asr && !localAsr)) {
      const question = sample
        ? '确认提交合成样本，使用 1 次额度？[y/N] '
        : '确认发送录音给转写服务？[y/N] '
      if ((await ask(question)).trim().toLowerCase() !== 'y') return false
    } else {
      if (localAsr) {
        try {
          text = await client.preview(wav.toString('base64'))
          console.log('本机试转写 · 请核对人名、数字和否定词', text)
        } catch (error) {
          if (!(error instanceof ApiError && error.status === 422)) throw error
          console.log(error.message)
        }
      }
      const entered = (
        await ask(
          text
            ? '输入 y 确认提交，或输入修正后的原话，回车丢弃  '
            : '补充原话后回车提交，直接回车丢弃  ',
        )
      ).trim()
      if (!entered) return false
      if (!text || entered.toLowerCase() !== 'y') text = entered
    }
    controller.signal.throwIfAborted()
    device?.status('sending')
    const key = randomUUID()
    const input = { text, wav: wav.toString('base64') }
    const send = () => client.submit(input, key)
    const result = await send().catch(async (error) => {
      if (!(error instanceof ApiError && !error.status) || controller.signal.aborted) throw error
      console.log('未收到回执，沿用提交编号重试一次。')
      return send()
    })
    console.log('已提交 ' + result.id.slice(0, 8) + '，请在网页或手机核对原话。')
    return true
  }
  async function startRecording() {
    if (busy || controller.signal.aborted) return
    busy = true
    try {
      mic = capture()
      device?.status('recording')
      console.log('● 正在使用电脑麦克风录音，松手结束，最长 10 秒。')
      const audio = await mic.audio
      mic = undefined
      if (controller.signal.aborted) return
      device?.status('sending')
      const sent = await submit(audio)
      device?.status(sent ? 'saved' : 'idle')
      if (!sent) console.log('录音已丢弃。')
    } catch (e) {
      if (!controller.signal.aborted) {
        console.error(e instanceof Error ? e.message : '录制失败')
        device?.status('error')
      }
    } finally {
      mic = undefined
      busy = false
    }
  }
  try {
    let info: DeviceInfo
    if (values.sample) {
      const idFile = new URL('sample-id', root)
      if (!existsSync(idFile))
        writeFileSync(idFile, randomBytes(16).toString('hex'), { mode: 0o600, flag: 'wx' })
      const id = readFileSync(idFile, 'utf8')
      if (!/^[0-9a-f]{32}$/.test(id)) throw Error('虚拟设备标识无效')
      info = { id, board: 'atoms3', version: '0.0.0' }
    } else {
      device = await openDevice(
        path!,
        (event) => {
          if (event === 'down') void startRecording()
          else mic?.stop()
        },
        (error) => {
          console.error(error.message)
          close()
        },
      )
      info = device.info
    }
    console.log(
      values.sample ? '虚拟 ATOM' : info.board,
      info.version,
      '· 标识末六位',
      info.id.slice(-6),
    )
    client = await pairing(info, !!values.pair, ask)
    const profile = await client.device()
    asr = profile.asr
    localAsr = profile.localAsr
    console.log(
      '当前账号',
      profile.owner,
      '·',
      profile.model,
      '·',
      localAsr ? '松手后在本机试转写，核对后提交' : asr ? '已开启外部转写' : '录音后需补充原话',
    )
    if (values.sample) {
      const fixture = new URL('../../fixtures/', import.meta.url)
      const { inputs } = JSON.parse(readFileSync(new URL('suite.json', fixture), 'utf8'))
      console.log(inputs.direct)
      await submit(readFileSync(new URL('audio/direct.wav', fixture)), inputs.direct)
    } else {
      console.log('按住屏幕开始录音，Ctrl+C 结束。')
      device!.status('idle')
      await done
    }
  } finally {
    close()
    await device?.close()
  }
}
main().catch((e) => {
  if (e.name === 'AbortError') return
  console.error(e.message)
  process.exitCode = 1
})
