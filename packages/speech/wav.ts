// Canonical 16 kHz mono PCM16, little-endian WAV header shared by all inputs.
export function wavHeader(dataBytes: number) {
  if (!Number.isInteger(dataBytes) || dataBytes < 2 || dataBytes > 320000 || dataBytes % 2)
    throw Error('录音长度无效')
  const data = new Uint8Array(44)
  const view = new DataView(data.buffer)
  const u32 = (p: number, x: number) => view.setUint32(p, x, true)
  const u16 = (p: number, x: number) => view.setUint16(p, x, true)
  const write = (p: number, s: string) =>
    data.set(
      Array.from(s, (c) => c.charCodeAt(0)),
      p,
    )
  write(0, 'RIFF')
  u32(4, dataBytes + 36)
  write(8, 'WAVEfmt ')
  u32(16, 16)
  u16(20, 1)
  u16(22, 1)
  u32(24, 16000)
  u32(28, 32000)
  u16(32, 2)
  u16(34, 16)
  write(36, 'data')
  u32(40, dataBytes)
  return data
}
