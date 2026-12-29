import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync } from 'expo-crypto'
import { File, Paths } from 'expo-file-system'
import * as SecureStore from 'expo-secure-store'
import { RecordingRetry } from './retry'

const name = 'nota.mobile.retry.v1'
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
const file = new File(Paths.cache, name + '.bin')

export const recordings = new RecordingRetry({
  async write(plain, additionalData) {
    const key = await AESEncryptionKey.generate()
    const sealed = await aesEncryptAsync(plain, key, { additionalData })
    await file.write(await sealed.combined())
    await SecureStore.setItemAsync(name, await key.encoded('base64'), options)
  },
  async read(additionalData) {
    const encoded = await SecureStore.getItemAsync(name, options)
    if (!file.exists && !encoded) return null
    if (!file.exists || !encoded) throw Error('待重试录音不完整')
    const key = await AESEncryptionKey.import(encoded, 'base64')
    return aesDecryptAsync(AESSealedData.fromCombined(await file.bytes()), key, { additionalData })
  },
  async clear() {
    try {
      await SecureStore.deleteItemAsync(name, options)
    } finally {
      if (file.exists) file.delete()
    }
  },
})
