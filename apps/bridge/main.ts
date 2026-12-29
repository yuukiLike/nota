import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { createInterface } from 'node:readline/promises'
import { ApiError, NotaClient, pairBoard, type Connection } from '@nota/client'
import { listDevices, openDevice, type DeviceInfo, type Device } from './serial.ts'
import { capture, type Capture } from './record.ts'
import { Outbox } from './outbox.ts'
import { bridgeUrl } from './server.ts'

const root = new URL('../../.nota/bridge/', import.meta.url)

async function pairing(
  base: string,
  info: DeviceInfo,
  renew: boolean,
  ask: (label: string) => Promise<string>,
) {
  const file = new URL(info.id + '.json', root)
  if (existsSync(file) && !renew) {
    const record = JSON.parse(readFileSync(file, 'utf8')) as Connection
    if (record.url === base) {
      const client = new NotaClient(record)
      try {
        // Only a matching board identity and a valid credential can report a new version.
        await client.reportBoard(info)
        return record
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
  writeFileSync(tmp, JSON.stringify(connection), {
    flag: 'wx',
    mode: 0o600,
  })
  renameSync(tmp, file)
  return connection
}

async function main() {
  const { values } = parseArgs({
    options: {
      list: { type: 'boolean' },
      sample: { type: 'boolean' },
      port: { type: 'string' },
      pair: { type: 'boolean' },
      queue: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  })
  if (values.help)
    return console.log('pnpm bridge [--list | --sample | --port <串口>] [--pair] [--queue]')
  const ports = values.sample ? [] : await listDevices()
  if (values.list) return console.log(ports.join('\n') || '没有找到 ESP USB 串口')
  const path = values.port || (ports.length === 1 ? ports[0] : undefined)
  if (!values.sample && !path)
    throw Error('需要一块 ATOM，请用 pnpm bridge --list 查看并通过 --port 选择，或使用 --sample')
  const base = bridgeUrl()
  const remote = base.startsWith('https://')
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
  let outbox: Outbox | undefined
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let asr: boolean
  let localAsr: boolean
  async function flush() {
    if (!outbox) return
    const { sent, pending, expired } = await outbox.flush()
    if (sent) console.log('已补传 ' + sent + ' 条，请核对原话。')
    if (pending) console.log('还有 ' + pending + ' 条录音等待补传。')
    if (expired) console.log('已清理 ' + expired + ' 条过期录音，请核对当天记录。')
  }
  async function submit(wav: Buffer, sample?: string) {
    const recordingId = randomUUID()
    let text = sample ?? ''
    if (sample || (asr && !localAsr)) {
      const question = sample
        ? '确认提交合成样本，使用 1 次额度？[y/N] '
        : '确认发送录音给转写服务？[y/N] '
      if ((await ask(question)).trim().toLowerCase() !== 'y') return false
    } else {
      if (localAsr) {
        if (
          remote &&
          (await ask('确认先向远端 Nota 发送录音试转写？[y/N] ')).trim().toLowerCase() !== 'y'
        )
          return false
        try {
          text = await client.preview(wav.toString('base64'))
          console.log('试转写 · 请核对人名、数字和否定词', text)
        } catch (error) {
          if (
            !(
              error instanceof ApiError &&
              (error.status === 422 || (outbox && (!error.status || error.status >= 500)))
            )
          )
            throw error
          console.log(error.message)
        }
      }
      const entered = (
        await ask(
          text
            ? '输入 y 确认提交，或输入修正后的原话，回车丢弃  '
            : '补充原话后回车提交录音和文字，直接回车丢弃  ',
        )
      ).trim()
      if (!entered) return false
      if (!text || entered.toLowerCase() !== 'y') text = entered
    }
    controller.signal.throwIfAborted()
    device?.status('sending')
    const key = randomUUID()
    const input = { text, wav: wav.toString('base64'), recordingId }
    const send = () => client.submit(input, key)
    const result = outbox
      ? await outbox.submit(input, key)
      : await send().catch(async (error) => {
          if (!(error instanceof ApiError && !error.status) || controller.signal.aborted) throw error
          console.log('未收到回执，沿用提交编号重试一次。')
          return send()
        })
    if (!result) {
      console.log('未收到回执，已在本机加密暂存。上海时间今天内将按原编号重试。')
      return null
    }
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
      if (sent === false) console.log('录音已丢弃。')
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
    console.log('Nota 服务', base)
    const connection = await pairing(base, info, !!values.pair, ask)
    client = new NotaClient(connection)
    const profile = await client.device()
    asr = profile.asr
    localAsr = profile.localAsr
    console.log(
      '当前账号',
      profile.owner,
      '·',
      profile.model,
      '·',
      localAsr
        ? remote
          ? '由远端 Nota 试转写'
          : '松手后在本机试转写，核对后提交'
        : asr
          ? '已开启外部转写'
          : '录音后需补充原话',
    )
    if (values.queue) {
      console.log('断网补传已开启。仅暂存已确认提交的录音，上海时间跨日停止重试。')
      outbox = new Outbox(root, connection, info.id, profile.processing, client)
      await flush()
    }
    if (values.sample) {
      const fixture = new URL('../../fixtures/', import.meta.url)
      const { inputs } = JSON.parse(readFileSync(new URL('suite.json', fixture), 'utf8'))
      console.log(inputs.direct)
      await submit(readFileSync(new URL('audio/direct.wav', fixture)), inputs.direct)
    } else {
      let reporting = false
      heartbeat = setInterval(async () => {
        if (reporting || controller.signal.aborted) return
        reporting = true
        try {
          await client.reportBoard(info)
          if (!controller.signal.aborted && !busy) await flush()
        } catch (e) {
          console.error(e instanceof Error ? e.message : '设备同步失败')
          if (e instanceof ApiError && [401, 403, 409].includes(e.status)) {
            close()
          }
        } finally {
          reporting = false
        }
      }, 60_000)
      console.log('按住屏幕开始录音，Ctrl+C 结束。')
      device!.status('idle')
      await done
    }
  } finally {
    clearInterval(heartbeat)
    close()
    await device?.close()
  }
}
main().catch((e) => {
  if (e.name === 'AbortError') return
  console.error(e.message)
  process.exitCode = 1
})
