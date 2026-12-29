import assert from 'node:assert/strict'
import test from 'node:test'
import { provider } from '@nota/agent'

const settings = {
  NOTA_A_URL: ' https://api.deepseek.com/ ',
  NOTA_A_MODEL: 'deepseek-flash',
  NOTA_A_KEY: ' ',
  DEEPSEEK_API_KEY: ' test-deepseek-key ',
}

test('DeepSeek · A 和继承地址的 B 可复用环境密钥，显式配置优先', () => {
  const config = provider('A', settings)
  assert.equal(config.key, 'test-deepseek-key')
  assert.deepEqual(provider('B', { ...settings, NOTA_B_URL: ' ' }), config)
  const explicit = { ...settings, NOTA_A_KEY: 'a-key' }
  assert.equal(provider('A', explicit).key, 'a-key')
  assert.equal(provider('B', explicit).key, 'a-key')
  assert.equal(provider('B', { ...explicit, NOTA_B_KEY: 'b-key' }).key, 'b-key')
  assert.throws(() => provider('A', { ...settings, DEEPSEEK_API_KEY: ' ' }), /缺少模型密钥/)
})

test('DeepSeek · 其他地址、独立 B 和转写服务不能借用环境密钥', () => {
  for (const NOTA_A_URL of [
    'https://api.deepseek.com.invalid',
    'https://api.deepseek.com/proxy',
    'https://api.deepseek.com:8443',
    'https://api.deepseek.com@other.invalid',
    'https://other.invalid/https://api.deepseek.com',
  ]) {
    for (const profile of ['A', 'B'] as const)
      assert.throws(() => provider(profile, { ...settings, NOTA_A_URL }), /缺少模型密钥|模型地址需/)
  }
  const separate = { ...settings, NOTA_B_URL: settings.NOTA_A_URL }
  assert.throws(() => provider('B', separate), /缺少模型密钥/)
  assert.equal(provider('B', { ...separate, NOTA_B_KEY: 'b-key' }).key, 'b-key')
  const speech = { ...settings, NOTA_ASR_URL: settings.NOTA_A_URL, NOTA_ASR_MODEL: 'asr' }
  assert.throws(() => provider('ASR', speech), /缺少模型密钥/)
})
