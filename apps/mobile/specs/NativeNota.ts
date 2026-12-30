import { TurboModuleRegistry, type TurboModule } from 'react-native'

export interface Spec extends TurboModule {
  randomUUID(): string
  readSecret(key: string): Promise<string | null>
  writeSecret(key: string, value: string): Promise<void>
  removeSecret(key: string): Promise<void>

  // The key never crosses the native boundary. Bytes cross as Base64.
  writeRetry(data: string, scope: string): Promise<void>
  readRetry(scope: string): Promise<string | null>
  clearRetry(): Promise<void>

  requestMicrophone(): Promise<boolean>
  startCapture(): Promise<void>
  stopCapture(): Promise<{ pcm: string; sampleRate: number }>
  cancelCapture(): void
  playAudio(wav: string): Promise<void>
  stopPlayback(): void
}

export default TurboModuleRegistry.getEnforcing<Spec>('NativeNota')
