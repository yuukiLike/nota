import { execFile } from 'node:child_process'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { validWav } from './audio.ts'
import { SpeechError } from './errors.ts'

export const voiceModel = new URL('../../.nota/campplus.onnx', import.meta.url)
export const voiceKey = new URL('../../.nota/voice.key', import.meta.url)
const checksum = 'e6af4d4c444f3dab01d991bb9b7d5af98eb979e329f6c8880a19d5553561ed25'
export const checkModel = (file: Buffer) => createHash('sha256').update(file).digest('hex') === checksum

export interface VoiceEngine {
  key: Buffer
  extract(audio: Buffer): Promise<number[]>
}

export function localVoice(key = readFileSync(voiceKey)): VoiceEngine {
  if (key.length !== 32 || !checkModel(readFileSync(voiceModel))) throw Error('声纹密钥或模型文件无效')
  const helper = fileURLToPath(new URL('./extract.cjs', import.meta.url))
  return {
    key,
    extract: (audio) =>
      new Promise((resolve, reject) => {
        const child = execFile(
          process.execPath,
          [helper, fileURLToPath(voiceModel)],
          { timeout: 12000, maxBuffer: 65536, env: { PATH: process.env.PATH } },
          (error, result) => {
            try {
              if (error) throw error
              resolve(JSON.parse(result))
            } catch {
              reject(new SpeechError('本地声纹模型暂不可用，请运行 pnpm voice:check', 'unavailable'))
            }
          },
        )
        child.stdin?.on('error', () => {}).end(audio)
      }),
  }
}

export function unit(vector: number[]) {
  const values = z.array(z.number().finite()).min(2).max(2048).parse(vector)
  const length = Math.hypot(...values)
  if (length < 1e-8 || !Number.isFinite(length))
    throw new SpeechError('声纹特征不足，请重新录制', 'insufficient')
  return values.map((v) => v / length)
}

export function similar(a: number[], b: number[]) {
  return a.length === b.length && a.reduce((sum, v, i) => sum + v * b[i], 0) >= 0.5
}

// A template is valid only for the account and model used for enrollment.
export function seal(engine: VoiceEngine, owner: string, vector: number[]) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', engine.key, iv)
  cipher.setAAD(Buffer.from(checksum + owner))
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(vector)), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted])
}
export function open(engine: VoiceEngine, owner: string, bytes: Buffer) {
  try {
    const decipher = createDecipheriv('aes-256-gcm', engine.key, bytes.subarray(0, 12))
    decipher.setAAD(Buffer.from(checksum + owner))
    decipher.setAuthTag(bytes.subarray(12, 28))
    return unit(
      JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString()),
    )
  } catch {
    throw new SpeechError('无法读取声纹，请删除后重新登记', 'unreadable')
  }
}

export function clip(base64: string) {
  const wav = Buffer.from(base64, 'base64')
  if (!validWav(wav) || wav.length < 64044) throw new SpeechError('请录制 2 到 10 秒清晰语音', 'invalid')
  // Reject quiet recordings before loading the model. This is not a liveness check.
  let active = 0
  for (let p = 44; p + 640 <= wav.length; p += 640) {
    let energy = 0
    for (let i = p; i < p + 640; i += 2) energy += wav.readInt16LE(i) ** 2
    if (energy / 320 > 200 ** 2) active++
  }
  if (active < 50) throw new SpeechError('有效声音太短或过轻，请靠近麦克风重录', 'insufficient')
  return wav
}
