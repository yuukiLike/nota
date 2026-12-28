// Generate synthetic fixtures locally. No microphone, speaker or network is used.
import { readFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const scratch = mkdtempSync(join(tmpdir(), 'nota-speech-'))
try {
  const { inputs } = JSON.parse(readFileSync('fixtures/suite.json', 'utf8'))
  mkdirSync('fixtures/audio', { recursive: true })
  const temp = join(scratch, 'voice.aiff')
  for (const [id, text] of Object.entries(inputs)) {
    execFileSync('say', ['-v', 'Tingting', '-r', '195', '-o', temp, text])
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
