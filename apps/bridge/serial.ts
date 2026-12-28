import { randomBytes } from 'node:crypto'
import type { EventEmitter } from 'node:events'

export class HandshakeTimeout extends Error {}

export type ButtonEvent = 'down' | 'up'
export type DeviceStatus = 'idle' | 'recording' | 'sending' | 'saved' | 'error'
export type Board = 'atoms3' | 'atoms3r'
export type DeviceInfo = { board: Board; id: string; version: string }
export type Device = {
  info: DeviceInfo
  status(value: DeviceStatus): void
  close(): Promise<void>
}

type Port = EventEmitter & {
  isOpen: boolean
  open(done: (error: Error | null) => void): void
  close(done: (error: Error | null) => void): void
  write(data: string): void
}

export async function listDevices() {
  const { SerialPort } = await import('serialport')
  return (await SerialPort.list())
    .filter((p) => p.vendorId?.toLowerCase() === '303a' && p.productId === '1001')
    .map((p) => p.path)
}

export async function openDevice(
  path: string,
  onButton: (event: ButtonEvent) => void,
  onDisconnect: (error: Error) => void,
) {
  if (!(await listDevices()).includes(path)) throw Error('未找到指定的 ESP USB 串口，请重新列出设备')
  const { SerialPort } = await import('serialport')
  return connectSerial(
    new SerialPort({ path, baudRate: 115200, autoOpen: false }),
    onButton,
    onDisconnect,
  )
}

export async function probeDevice(path: string) {
  const device = await openDevice(
    path,
    () => {},
    () => {},
  )
  await device.close()
  return device.info
}

// Keep the protocol independent of OS serial bindings so CI needs no hardware.
export function connectSerial(
  port: Port,
  onButton: (event: ButtonEvent) => void,
  onDisconnect: (error: Error) => void,
): Promise<Device> {
  return new Promise((resolve, reject) => {
    const challenge = randomBytes(8).toString('hex')
    let connected = false
    let enabled = false
    let pressed = false
    let closed = false
    let timer: NodeJS.Timeout
    let lastSeen = Date.now()

    async function close() {
      if (closed) return
      closed = true
      clearInterval(timer)
      if (port.isOpen)
        await new Promise<void>((done, fail) => port.close((error) => (error ? fail(error) : done())))
    }
    function fail(error: Error) {
      if (closed) return
      void close().catch(() => {})
      if (connected) onDisconnect(error)
      else reject(error)
    }
    function send(value: string) {
      if (!closed && port.isOpen) port.write('NOTA/1 ' + value + '\n')
    }
    function status(value: DeviceStatus) {
      if (value === 'idle') enabled = true
      send(value)
    }
    function receive(line: string) {
      if (closed) return
      if (!connected) {
        const info =
          /^NOTA\/1 info ([a-f0-9]{16}) (atoms3r?) (\d{1,3}\.\d{1,3}\.\d{1,3}) ([a-f0-9]{32})$/.exec(
            line,
          )
        if (!info || info[1] !== challenge) return
        connected = true
        clearInterval(timer)
        lastSeen = Date.now()
        timer = setInterval(() => {
          if (Date.now() - lastSeen > 7500) fail(Error('设备心跳中断，请重新连接'))
          else send('ping')
        }, 2000)
        resolve({ info: { board: info[2] as Board, version: info[3], id: info[4] }, status, close })
      } else if (line === 'NOTA/1 pong') {
        lastSeen = Date.now()
      } else if (enabled && line === 'NOTA/1 down' && !pressed) {
        pressed = true
        onButton('down')
      } else if (enabled && line === 'NOTA/1 up' && pressed) {
        pressed = false
        onButton('up')
      }
    }
    // Discard an oversized frame through its newline, including any valid-looking suffix.
    let frame = ''
    port.on('data', (chunk: Buffer) => {
      for (const byte of chunk) {
        if (byte === 10) {
          if (frame.length <= 128) receive(frame.replace(/\r$/, ''))
          frame = ''
        } else if (frame.length <= 128) frame += String.fromCharCode(byte)
      }
    })
    port.on('error', fail)
    port.on('close', () => fail(Error('设备已断开')))
    port.open((error) => {
      if (error) return fail(error)
      lastSeen = Date.now()
      timer = setInterval(() => {
        if (Date.now() - lastSeen > 5500)
          fail(new HandshakeTimeout('未收到 Nota 握手，请检查固件和板型'))
        else send('hello ' + challenge)
      }, 500)
      send('hello ' + challenge)
    })
  })
}
