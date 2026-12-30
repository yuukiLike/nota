import { fromByteArray, toByteArray } from 'base64-js'
import NativeNota from './specs/NativeNota'
import { RecordingRetry } from './retry'

export const recordings = new RecordingRetry({
  write: (data, scope) => NativeNota.writeRetry(fromByteArray(data), fromByteArray(scope)),
  async read(scope) {
    const data = await NativeNota.readRetry(fromByteArray(scope))
    return data === null ? null : toByteArray(data)
  },
  clear: () => NativeNota.clearRetry(),
})
