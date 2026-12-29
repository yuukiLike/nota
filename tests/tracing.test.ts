import assert from 'node:assert/strict'
import test from 'node:test'

// Separate test process so the graph runtime is loaded after the inherited flags.
test('离线便签和词库不继承外部追踪，嵌套节点不发起网络请求', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}))
  process.env.LANGSMITH_TRACING = 'true'
  process.env.LANGCHAIN_TRACING_V2 = 'true'
  process.env.LANGSMITH_ENDPOINT = 'http://127.0.0.1:1'
  const { localModel, runAgent } = await import('../packages/agent/index.ts')
  const { runVocabulary } = await import('../packages/agent/vocabulary.ts')
  const { vocabularyAgent } = await import('../packages/agent/catalog.ts')
  const note = await runAgent('查北辰', '', localModel(), async () => [{ id: '1', text: '北辰 12 套' }])
  const words = await runVocabulary(vocabularyAgent, '诺塔', 'Nota', async () => [])
  assert.equal(note.calls, 2)
  assert.equal(words.trace.calls, 2)
  assert.equal(fetch.mock.callCount(), 0)
})
