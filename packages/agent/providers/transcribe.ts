import { z } from 'zod'
import { ServiceError } from '../types.ts'
import { provider } from './config.ts'
import { send } from './request.ts'

export async function transcribe(buffer: Uint8Array, config = provider('ASR')) {
  const audio = new FormData()
  audio.append('model', config.model)
  audio.append('language', 'zh')
  audio.append('file', new Blob([new Uint8Array(buffer)], { type: 'audio/wav' }), 'input.wav')
  const result = z
    .object({ text: z.string().trim().min(1).max(2000) })
    .safeParse(await send(config, '/audio/transcriptions', audio))
  if (!result.success) throw new ServiceError('转写结果为空或格式无效')
  return result.data.text
}
