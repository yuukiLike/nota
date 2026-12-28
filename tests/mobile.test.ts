import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { validWav } from '../packages/agent/audio.ts'
import { VoiceBuffer } from '../apps/mobile/pcm.ts'

test('手机原始 PCM 以回调分块采集后，样本内容和 WAV 头逐字节相同', () => {
  const wav = readFileSync(new URL('../fixtures/audio/direct.wav', import.meta.url))
  const mic = new VoiceBuffer()
  for (let i = 44; i < wav.length; i += 3200)
    mic.append({
      data: Uint8Array.from(wav.subarray(i, i + 3200)).buffer,
      channels: 1,
      sampleRate: 16000,
    })
  const draft = mic.finish()
  assert.deepEqual(Buffer.from(draft.wav, 'base64'), wav)
  assert.equal(draft.duration, (wav.length - 44) / 32000)
})

test('44.1 kHz 双声道按真实采样率合并为单声道，不因回调边界损失样本', () => {
  const frames = new Int16Array(44100 * 2)
  for (let i = 0; i < 44100; i++) {
    frames[2 * i] = i % 2000
    frames[2 * i + 1] = -frames[2 * i] + 400
  }
  const mic = new VoiceBuffer()
  for (let offset = 0; offset < frames.length; offset += 1030)
    mic.append({ data: frames.slice(offset, offset + 1030).buffer, channels: 2, sampleRate: 44100 })
  const { duration, wav } = mic.finish()
  const data = Buffer.from(wav, 'base64')
  assert.ok(validWav(data))
  assert.equal(duration, 1)
  for (let i = 44; i < data.length; i += 2) assert.equal(data.readInt16LE(i), 200)
})

test('9 秒自动封顶，拒绝空录音、半帧和采样率突变', () => {
  const mic = new VoiceBuffer()
  assert.throws(() => mic.finish(), /太短/)
  assert.throws(() => mic.append({ channels: 1, sampleRate: 16000, data: new ArrayBuffer(1) }), /格式/)
  mic.append({ channels: 1, sampleRate: 48000, data: new ArrayBuffer(8) })
  assert.throws(() => mic.append({ channels: 1, sampleRate: 16000, data: new ArrayBuffer(8) }), /格式/)
  assert.equal(mic.append({ channels: 1, sampleRate: 48000, data: new ArrayBuffer(48000 * 20) }), true)
  const { duration, wav } = mic.finish()
  assert.equal(duration, 9)
  assert.ok(validWav(Buffer.from(wav, 'base64')))
})
