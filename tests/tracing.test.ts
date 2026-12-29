import assert from 'node:assert/strict'
import test from 'node:test'

test('AI SDK 离线工具循环和转写纠错不发起外部请求', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}))
  const { localModel, runAgent } = await import('@nota/agent')
  const { runVocabulary } = await import('@nota/agent/vocabulary')
  const { vocabularyAgent } = await import('@nota/agent/catalog')
  const note = await runAgent('查北辰', '', localModel(), async () => [{ id: '1', text: '北辰 12 套' }])
  const words = await runVocabulary(vocabularyAgent, '诺塔', 'Nota', async () => [])
  assert.equal(note.calls, 2)
  assert.equal(words.trace.calls, 2)
  assert.equal(fetch.mock.callCount(), 0)
})
