import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { checkModel, localVoice, similar, unit, voiceKey, voiceModel } from '../apps/api/voice.ts'

if (process.argv.includes('--setup')) {
  mkdirSync(new URL('.', voiceKey), { recursive: true, mode: 0o700 })
  if (!existsSync(voiceModel)) {
    console.log('下载本地中文说话人模型 CAMPPlus（约 27 MB）…')
    const response = await fetch(
      'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx',
      { signal: AbortSignal.timeout(120000) },
    )
    if (!response.ok) throw Error('模型下载失败，请检查网络')
    const data = Buffer.from(await response.arrayBuffer())
    if (!checkModel(data)) throw Error('文件校验未通过，请检查模型版本')
    writeFileSync(voiceModel, data, { mode: 0o600, flag: 'wx' })
  }
  if (!existsSync(voiceKey)) writeFileSync(voiceKey, randomBytes(32), { mode: 0o600, flag: 'wx' })
}
if (!existsSync(voiceModel)) throw Error('请先运行 pnpm voice:setup')
const model = localVoice(existsSync(voiceKey) ? readFileSync(voiceKey) : randomBytes(32))
const sample = async (name: string) =>
  unit(await model.extract(readFileSync('fixtures/audio/' + name + '.wav')))
const a = await sample('remember')
const b = await sample('prepare')
if (!similar(a, b)) throw Error('同合成音色样本未通过，请检查模型')
console.log('✓ 本地声纹模型 · 两段不同内容的合成录音比对成功，不登记、不上传')
if (process.argv.includes('--setup'))
  console.log('使用独立账号，在 .env.local 设置 NOTA_VOICE=1 后重启。')
