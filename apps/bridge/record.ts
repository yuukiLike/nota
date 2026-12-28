import { spawn } from 'node:child_process'

import { pcmWav } from '../../packages/agent/audio.ts'

export type Capture = { audio: Promise<Buffer>; stop: () => void; cancel: () => void }
export function capture(): Capture {
  const index = process.env.NOTA_MIC_INDEX || '0'
  if (process.platform !== 'darwin' || !/^\d{1,3}$/.test(index))
    throw Error('录音需在 macOS 上配置 NOTA_MIC_INDEX，或用 --sample')
  const child = spawn(
    'ffmpeg',
    [
      '-nostdin',
      '-loglevel',
      'error',
      '-f',
      'avfoundation',
      '-i',
      ':' + index,
      '-t',
      '10',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-f',
      's16le',
      'pipe:1',
    ],
    { stdio: ['ignore', 'pipe', 'ignore'], env: { PATH: process.env.PATH, HOME: process.env.HOME } },
  )
  const chunks: Buffer[] = []
  child.stdout.on('data', (data) => chunks.push(data))
  let stopping = false
  let deadline: NodeJS.Timeout
  const cancel = () => {
    child.kill('SIGKILL')
  }
  const stop = () => {
    if (stopping) return
    stopping = true
    child.kill('SIGINT')
    clearTimeout(deadline)
    deadline = setTimeout(cancel, 1200)
  }
  deadline = setTimeout(stop, 10000)
  const audio = new Promise<Buffer>((resolve, reject) => {
    child.on('error', () => reject(Error('无法启动 FFmpeg，请安装后重试')))
    child.on('close', (code) => {
      clearTimeout(deadline)
      if ((!stopping && code !== 0) || !chunks.length)
        return reject(Error('未收到录音，请检查终端麦克风权限和 NOTA_MIC_INDEX'))
      try {
        resolve(pcmWav(Buffer.concat(chunks)))
      } catch (e) {
        reject(e)
      }
    })
  })
  return { audio, stop, cancel }
}
