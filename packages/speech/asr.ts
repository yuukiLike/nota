import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { SpeechError } from './errors.ts'
import { validWav } from './audio.ts'

export const asrDirectory = new URL('../../.nota/asr/', import.meta.url)
const files = {
  'model.int8.onnx': '3ef6c19369b912f7caf3cef8e545c5ccd1a33d9d7ec792a46668dc41c4b229ec',
  'tokens.txt': '4b2d964e18b9cf139b473003b6698fb2ed9a2a5ec55b93daa677b28f578897aa',
}

export function verifyAsr(directory = asrDirectory) {
  for (const [name, expected] of Object.entries(files)) {
    const path = new URL(name, directory)
    let data: Buffer
    try {
      data = readFileSync(path)
    } catch {
      throw new SpeechError('未找到本地转写文件 ' + name + '，请运行 pnpm asr:setup')
    }
    if (createHash('sha256').update(data).digest('hex') !== expected)
      throw new SpeechError('转写模型校验失败，请移走 .nota/asr 后重新运行 pnpm asr:setup')
  }
}

// The recognizer can produce words even for all-zero PCM. Reject clips with
// less than 100 ms of audible samples, without interpreting them as speech.
function audible(wav: Buffer) {
  let frames = 0
  for (let p = 44; p + 640 <= wav.length; p += 640) {
    let energy = 0
    for (let i = p; i < p + 640; i += 2) energy += wav.readInt16LE(i) ** 2
    if (energy / 320 > 100 ** 2 && ++frames >= 5) return true
  }
  return false
}

export function localAsr(): (audio: Uint8Array) => Promise<string> {
  verifyAsr()
  const helper = fileURLToPath(new URL('./transcribe.cjs', import.meta.url))
  const model = fileURLToPath(new URL('model.int8.onnx', asrDirectory))
  const tokens = fileURLToPath(new URL('tokens.txt', asrDirectory))
  return async (audio) => {
    const wav = Buffer.from(audio)
    if (!validWav(wav)) throw new SpeechError('请提供 10 秒内的单声道 16 kHz PCM16 WAV')
    if (wav.length < 8044 || !audible(wav)) throw new SpeechError('录音太短或声音太轻，请重录或手填原话')
    return new Promise<string>((resolve, reject) => {
      const child = execFile(
        process.execPath,
        [helper, model, tokens],
        { timeout: 15000, maxBuffer: 65536, env: { PATH: process.env.PATH } },
        (error, output) => {
          try {
            if (error) throw error
            const text: unknown = JSON.parse(output)
            if (typeof text !== 'string' || !text.trim() || text.length > 2000)
              return reject(new SpeechError('未识别到有效原话，请重录或手填原话'))
            resolve(text.trim())
          } catch {
            reject(new SpeechError('本地转写失败，请运行 pnpm asr:check'))
          }
        },
      )
      child.stdin?.on('error', () => {}).end(wav)
    })
  }
}
