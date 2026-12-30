import { recordingExpired, type Connection, type NotaClient, type Run } from '@nota/client'

export type Recording = {
  input: { text: string; wav: string; recordingId: string }
  key: string
  created: number
  processing: string
}

// The native driver stores only a random AES key in the iOS Keychain. Its file
// contains the nonce, ciphertext and authentication tag.
export type RecordingStorage = {
  write: (plain: Uint8Array, scope: Uint8Array) => Promise<void>
  read: (scope: Uint8Array) => Promise<Uint8Array | null>
  clear: () => Promise<void>
}

function scope({ url, owner, token }: Connection, processing: string) {
  return new TextEncoder().encode(JSON.stringify([url, owner, token, processing]))
}

export function retryNotice(recording: Recording, processing: string, runs: Run[]) {
  if (runs.some((run) => run.recordingId === recording.input.recordingId))
    return '已在对话中找到这段录音，无需再次提交。'
  if (recording.processing !== processing) return '处理模式已改变，已停止重试。请先在历史中核对。'
  if (recordingExpired(recording.created)) return '这段录音已跨日，已停止重试。请先在历史中核对。'
  return ''
}

// Serialize disk operations so a sign-out cannot race a write from the old session.
export class RecordingRetry {
  private queue = Promise.resolve()
  private revision = 0
  constructor(private storage: RecordingStorage) {}

  private enqueue<T>(work: () => Promise<T>) {
    const next = this.queue.then(work)
    this.queue = next.then(
      () => {},
      () => {},
    )
    return next
  }

  clear() {
    this.revision++
    return this.enqueue(() => this.storage.clear())
  }

  save(connection: Connection, recording: Recording) {
    this.revision++
    return this.enqueue(() =>
      this.storage.write(
        new TextEncoder().encode(JSON.stringify(recording)),
        scope(connection, recording.processing),
      ),
    )
  }

  restore(connection: Connection, processing: string) {
    return this.enqueue(async () => {
      const bytes = await this.storage.read(scope(connection, processing))
      if (!bytes) return null
      const recording: Recording = JSON.parse(new TextDecoder().decode(bytes))
      if (
        typeof recording?.input?.recordingId !== 'string' ||
        typeof recording.input.wav !== 'string' ||
        typeof recording.key !== 'string' ||
        typeof recording.input.text !== 'string' ||
        !Number.isSafeInteger(recording.created) ||
        recording.processing !== processing
      )
        throw Error('待重试录音无效')
      return recording
    })
  }

  // Called only on an explicit submit/retry. Never rewrite an existing retry
  // before sending: interruption during a retry must preserve the first copy.
  async send(client: Pick<NotaClient, 'submit'>, recording: Recording, processing: string, runs: Run[]) {
    const revision = this.revision
    const notice = retryNotice(recording, processing, runs)
    let rejection: unknown
    if (!notice) {
      try {
        await client.submit(recording.input, recording.key)
      } catch (error) {
        const status = error instanceof Error && 'status' in error ? error.status : undefined
        if (typeof status !== 'number' || status < 400 || status >= 500 || status === 408)
          return { pending: true, error }
        rejection = error
      }
    }
    // A delayed response from a signed-out account must never erase a new draft.
    if (this.revision === revision) {
      try {
        await this.clear()
      } catch {
        return { pending: false, error: rejection, notice, cleanupFailed: true }
      }
    }
    return { pending: false, error: rejection, notice }
  }
}
