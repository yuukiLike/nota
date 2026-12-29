// Generate synthetic fixtures locally. No microphone, speaker or network is used.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { loadSuite } from '@nota/evals/suite'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const scratch = mkdtempSync(join(tmpdir(), 'nota-speech-'))
try {
  const { inputs } = loadSuite(process.argv[2])
  mkdirSync('fixtures/audio', { recursive: true })
  const temp = join(scratch, 'voice.wav')
  for (const [id, text] of Object.entries(inputs)) {
    execFileSync('say', [
      '-v',
      'Tingting',
      '-r',
      '195',
      '--file-format=WAVE',
      '--data-format=LEI16@16000',
      '-o',
      temp,
      text,
    ])
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-i',
      temp,
      '-ac',
      '1',
      '-ar',
      '16000',
      '-c:a',
      'pcm_s16le',
      '-bitexact',
      'fixtures/audio/' + id + '.wav',
    ])
  }
} finally {
  rmSync(scratch, { recursive: true })
}
