export class SpeechError extends Error {
  constructor(
    message: string,
    readonly reason: 'invalid' | 'insufficient' | 'unreadable' | 'unavailable' = 'insufficient',
  ) {
    super(message)
  }
}
