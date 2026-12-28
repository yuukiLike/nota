import { fromByteArray } from 'base64-js'
import { wavHeader } from '@nota/client'

export const seconds = 9
const rate = 16000

// Each callback can split a resampling interval. Carry its weighted sum forward
// so hardware fallback rates (e.g. 44.1 kHz) do not introduce gaps between blocks.
export class VoiceBuffer {
  private bytes = new Uint8Array(44 + rate * seconds * 2)
  private pcm = new DataView(this.bytes.buffer, 44)
  private length = 0
  private sourceRate = 0
  private weight = 0
  private sum = 0

  append({ data, sampleRate, channels }: { data: ArrayBuffer; sampleRate: number; channels: number }) {
    if (
      !Number.isInteger(sampleRate) ||
      sampleRate < 8000 ||
      sampleRate > 192000 ||
      (this.sourceRate && this.sourceRate !== sampleRate) ||
      (channels !== 1 && channels !== 2) ||
      data.byteLength % (channels * 2)
    )
      throw Error('录音格式发生变化，请重试')
    this.sourceRate = sampleRate
    const samples = new DataView(data)
    for (let p = 0; p < data.byteLength; p += 2 * channels) {
      const left = samples.getInt16(p, true)
      const value = channels === 1 ? left : (left + samples.getInt16(p + 2, true)) / 2
      let remaining = rate
      while (remaining > 0) {
        const take = Math.min(remaining, sampleRate - this.weight)
        this.sum += take * value
        remaining -= take
        this.weight += take
        if (this.weight === sampleRate) {
          this.pcm.setInt16(2 * this.length, Math.round(this.sum / sampleRate), true)
          this.sum = 0
          this.weight = 0
          if (++this.length === rate * seconds) return true
        }
      }
    }
    return false
  }

  finish() {
    if (this.length < rate / 4) throw Error('录音太短，请重试')
    const size = this.length * 2
    this.bytes.set(wavHeader(size))
    return { wav: fromByteArray(this.bytes.subarray(0, 44 + size)), duration: this.length / rate }
  }
}
