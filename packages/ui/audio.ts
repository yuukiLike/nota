// Normalize browser codecs and imported clips before submitting to Nota.
export async function normalize(file: Blob) {
  if (!file.size || file.size > 12_000_000) throw Error('录音为空或文件超过 12 MB')
  const ctx = new OfflineAudioContext(1, 1, 16000)
  const audio = await ctx.decodeAudioData(await file.arrayBuffer())
  if (audio.duration > 10.3) throw Error('请选用 10 秒以内的录音')
  const length = Math.min(audio.length, 160000)
  const data = new Uint8Array(44 + length * 2)
  const view = new DataView(data.buffer)
  const u32 = (p: number, x: number) => view.setUint32(p, x, true)
  const u16 = (p: number, x: number) => view.setUint16(p, x, true)
  const write = (p: number, s: string) => data.set(new TextEncoder().encode(s), p)
  write(0, 'RIFF')
  u32(4, data.length - 8)
  write(8, 'WAVEfmt ')
  u32(16, 16)
  u16(20, 1)
  u16(22, 1)
  u32(24, 16000)
  u32(28, 32000)
  u16(32, 2)
  u16(34, 16)
  write(36, 'data')
  u32(40, length * 2)
  const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i))
  for (let i = 0; i < length; i++) {
    const value = channels.reduce((sum, channel) => sum + channel[i], 0) / channels.length
    view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, value)) * 32767), true)
  }
  let binary = ''
  for (let i = 0; i < data.length; i += 8192)
    binary += String.fromCharCode(...data.subarray(i, i + 8192))
  return btoa(binary)
}
