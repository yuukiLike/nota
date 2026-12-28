import { wavHeader } from '../client/wav.ts'
export function validWav(audio: Buffer) {
  const str = (pos: number) => audio.toString('ascii', pos, pos + 4)
  return !(
    audio.length < 46 ||
    audio.length > 320044 ||
    audio.length % 2 ||
    str(0) !== 'RIFF' ||
    str(8) !== 'WAVE' ||
    str(12) !== 'fmt ' ||
    audio.readUInt32LE(16) !== 16 ||
    audio.readUInt16LE(20) !== 1 ||
    audio.readUInt16LE(22) !== 1 ||
    audio.readUInt32LE(24) !== 16000 ||
    audio.readUInt32LE(28) !== 32000 ||
    audio.readUInt16LE(32) !== 2 ||
    audio.readUInt16LE(34) !== 16 ||
    str(36) !== 'data' ||
    audio.readUInt32LE(40) !== audio.length - 44 ||
    audio.readUInt32LE(4) !== audio.length - 8
  )
}

export function pcmWav(pcm: Buffer) {
  const data = pcm.subarray(0, 320000)
  if (data.length < 8000 || data.length % 2) throw Error('录音太短，请按住屏幕再说话')
  return Buffer.concat([wavHeader(data.length), data])
}
