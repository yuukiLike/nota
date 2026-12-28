import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { asrDirectory, localAsr, verifyAsr } from '../apps/api/local-asr.ts'

const release = 'sherpa-onnx-paraformer-zh-small-2024-03-09'
const checksum = 'da92b3db5218c5be53aad53e57d1b6e63e7fc98a0e054fbdd6dbe18e9c6b1450'
const { values } = parseArgs({ options: { setup: { type: 'boolean' } } })

if (values.setup && !existsSync(asrDirectory)) {
  console.log('正在下载本地中文转写模型 Paraformer（约 78 MB）…')
  const url =
    'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/' + release + '.tar.bz2'
  const response = await fetch(url, { signal: AbortSignal.timeout(180000) })
  if (!response.ok) throw Error('转写模型下载失败，HTTP ' + response.status)
  const archive = Buffer.from(await response.arrayBuffer())
  if (createHash('sha256').update(archive).digest('hex') !== checksum)
    throw Error('转写模型压缩包校验失败，已停止安装')
  const root = new URL('../', asrDirectory)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const temp = mkdtempSync(fileURLToPath(new URL('asr-install-', root)))
  try {
    execFileSync(
      'tar',
      [
        '-xjf',
        '-',
        '-C',
        temp,
        '--strip-components=1',
        release + '/model.int8.onnx',
        release + '/tokens.txt',
      ],
      {
        input: archive,
        timeout: 60000,
        env: { PATH: process.env.PATH },
      },
    )
    verifyAsr(pathToFileURL(temp + '/'))
    renameSync(temp, asrDirectory)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

const transcribe = localAsr()
const sample = readFileSync(new URL('../fixtures/audio/direct.wav', import.meta.url))
const text = await transcribe(sample)
if (!text.includes('电池')) throw Error('本地转写未识别样本中的“电池”，请检查模型及录音')
await assert.rejects(transcribe(sample.fill(0, 44)), /声音太轻/)
console.log('✓ 本地转写 · ' + text + '（合成样本，不上传、不写入账号）')
if (values.setup) console.log('在 .env.local 设置 NOTA_LOCAL_ASR=1 后重启服务。')
