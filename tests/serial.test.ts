import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { connectSerial, HandshakeTimeout, type Board, type DeviceInfo } from '../apps/bridge/serial.ts'
import { firmware } from '../firmware/cli.ts'

const version = readFileSync(new URL('../firmware/src/version.h', import.meta.url), 'utf8').split('"')[1]
const id = '0123456789abcdef'.repeat(2)
const info: DeviceInfo = { board: 'atoms3r', version, id }

class TestPort extends EventEmitter {
  isOpen = false
  frames: string[] = []
  open(callback: (error: Error | null) => void) {
    this.isOpen = true
    callback(null)
  }
  write(frame: string) {
    this.frames.push(frame)
  }
  close(callback: (error: Error | null) => void) {
    this.isOpen = false
    this.emit('close')
    callback(null)
  }
  input(data: string) {
    this.emit('data', Buffer.from(data))
  }
  respond() {
    const token = this.frames[0].trim().split(' ')[2]
    this.input('ESP-ROM\r\nNOTA/1 down\nNOTA/1 info ' + '0'.repeat(16) + ' atoms3 0.0.1 ' + id + '\n')
    this.input('NOTA/1 info ' + token + ' atoms3r ')
    this.input(version + ' ' + id + '\r\n')
  }
}

test('USB 分帧、旧握手、解锁前输入、超长消息和重复按键', async () => {
  const port = new TestPort()
  const events: string[] = []
  const ready = connectSerial(
    port,
    (event) => events.push(event),
    () => events.push('lost'),
  )
  port.respond()
  const device = await ready
  assert.deepEqual(device.info, info)
  port.input('NOTA/1 down\nNOTA/1 up\n')
  device.status('idle')
  port.input('X'.repeat(5000) + 'NOTA/1 down\nNOTA/1 up\nNOTA/1 do')
  port.input('wn\r\nNOTA/1 down\nNOTA/1 up\nNOTA/1 up\n')
  device.status('saved')
  await device.close()
  assert.deepEqual(port.frames.slice(1), ['NOTA/1 idle\n', 'NOTA/1 saved\n'])
  assert.deepEqual(events, ['down', 'up'])
  assert.equal(port.isOpen, false)
})

test('握手失败释放串口，录音中断线只通知一次且停止收发', async () => {
  const port = new TestPort()
  const events: string[] = []
  const connect = (serial: TestPort) =>
    connectSerial(
      serial,
      (event) => events.push(event),
      () => events.push('lost'),
    )
  const failed = connect(port)
  port.emit('error', Error('unplugged'))
  await assert.rejects(failed, /unplugged/)
  assert.equal(port.isOpen, false)

  const second = new TestPort()
  const ready = connect(second)
  second.respond()
  const device = await ready
  device.status('idle')
  second.input('NOTA/1 down\n')
  second.emit('error', Error('unplugged'))
  second.emit('close')
  second.input('NOTA/1 up\n')
  device.status('saved')
  await device.close()
  assert.deepEqual(events, ['down', 'lost'])
  assert.equal(second.frames.length, 2)
})

test('握手和心跳有超时限制，失联后停止接收按键', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  const silent = new TestPort()
  const failed = connectSerial(
    silent,
    () => assert.fail(),
    () => assert.fail(),
  )
  t.mock.timers.tick(6000)
  await assert.rejects(failed, HandshakeTimeout)
  assert.equal(silent.isOpen, false)
  const port = new TestPort()
  let disconnected = 0
  const ready = connectSerial(
    port,
    () => assert.fail(),
    () => disconnected++,
  )
  port.respond()
  const device = await ready
  device.status('idle')
  t.mock.timers.tick(4000)
  assert.equal(port.frames.at(-1), 'NOTA/1 ping\n')
  port.input('NOTA/1 pong\n')
  t.mock.timers.tick(4000)
  assert.equal(disconnected, 0)
  t.mock.timers.tick(4000)
  assert.equal(disconnected, 1)
  assert.equal(port.isOpen, false)
  port.input('NOTA/1 down\n')
})

function fixture() {
  const calls: string[] = []
  const io = {
    listDevices: async () => ['/dev/usb'],
    probeDevice: async (): Promise<DeviceInfo> => ({ ...info, version: '0.9.9' }),
    pio: (board: Board, path?: string) => {
      calls.push(path ? 'upload ' + path : 'build ' + board)
    },
    afterUpload: async () => info,
  }
  return { calls, io }
}

test('固件升级要求明确写入标志与板型匹配，拒绝降级、设备掉包及未知端口', async (t) => {
  t.mock.method(console, 'log', () => {})
  t.mock.method(console, 'warn', () => {})
  const { io, calls } = fixture()
  const args = ['upgrade', 'atoms3r', '/dev/usb', '--confirm']
  await firmware(args.slice(0, -1), io)
  await assert.rejects(firmware(['upgrade', 'atoms3', '/dev/usb', '--confirm'], io), /板型/)
  await assert.rejects(firmware(['install', 'atoms3r', '/dev/other', '--confirm'], io), /串口/)
  await assert.rejects(firmware([...args, '--extra'], io), /pnpm firmware/)
  await assert.rejects(
    firmware(args, { ...io, probeDevice: async () => ({ ...info, version: '999.0.0' }) }),
    /降级/,
  )
  await firmware(args, { ...io, probeDevice: async () => info })
  assert.deepEqual(calls, [])
  let times = 0
  await assert.rejects(
    firmware(args, {
      ...io,
      probeDevice: async () => ({ ...(await io.probeDevice()), id: times++ ? id : 'f'.repeat(32) }),
    }),
    /发生变化/,
  )
  assert.deepEqual(calls, ['build atoms3r'])
})

test('首次安装只允许跳过握手超时，正常升级回读版本与标识不符时必须失败', async (t) => {
  t.mock.method(console, 'log', () => {})
  t.mock.method(console, 'warn', () => {})
  const { io, calls } = fixture()
  const args = ['upgrade', 'atoms3r', '/dev/usb', '--confirm']
  const fresh = {
    ...io,
    probeDevice: async () => {
      throw new HandshakeTimeout('未握手')
    },
  }
  await assert.rejects(firmware(args, fresh), /未握手/)
  await assert.rejects(
    firmware(['install', ...args.slice(1)], {
      ...io,
      probeDevice: async () => {
        throw Error('串口占用')
      },
    }),
    /占用/,
  )
  assert.deepEqual(calls, [])
  await firmware(['install', ...args.slice(1)], fresh)
  assert.deepEqual(calls, ['build atoms3r', 'upload /dev/usb'])
  await assert.rejects(
    firmware(args, { ...io, afterUpload: async () => ({ ...info, version: '0.0.0' }) }),
    /版本不符/,
  )
  await assert.rejects(
    firmware(args, { ...io, afterUpload: async () => ({ ...info, id: 'e'.repeat(32) }) }),
    /标识变化/,
  )
  await firmware(['rollback', ...args.slice(1)], {
    ...io,
    probeDevice: async () => ({ ...info, version: '999.0.0' }),
  })
})
