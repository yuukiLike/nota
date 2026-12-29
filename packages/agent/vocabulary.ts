import { z } from 'zod'
import type { Analysis, Correction, Profile, Trace, Word } from './catalog.ts'
import { Annotation, describeGraph, END, recordNodes, START, StateGraph } from './runtime.ts'

export const wordKey = (text: string) => text.normalize('NFKC').trim().toLowerCase()
export const spellings = (word: Pick<Word, 'term' | 'aliases'>) =>
  [word.term, ...word.aliases].map(wordKey)

// Keep Latin product names together and use unchanged Chinese characters as anchors.
const split = (s: string) =>
  s.normalize('NFKC').match(/[a-zA-Z](?:[a-zA-Z0-9+#]|[._-](?=[a-zA-Z0-9]))*|[\p{L}\p{N}]/gu) ?? []
function replacements(before: string, after: string) {
  const a = split(before),
    b = split(after)
  if (!a.length || !b.length || a.length > 512 || b.length > 512) return []
  // Longest common subsequence over short dictation clips.
  const table = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
  const pairs: Correction[] = []
  let i = 0,
    j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++
      j++
      continue
    }
    const start = i,
      next = j
    while ((i < a.length || j < b.length) && a[i] !== b[j]) {
      if (j === b.length || (i < a.length && table[i + 1][j] >= table[i][j + 1])) i++
      else j++
    }
    let alias = a.slice(start, i).join('')
    let term = b.slice(next, j).join('')
    // For Chinese names require a clear name marker and keep the shared first character.
    const named = /^(项目|公司|团队|老师|同学|先生|女士|工作室)/.test(b.slice(j, j + 3).join(''))
    if (
      alias.length === 1 &&
      term.length === 1 &&
      start > 0 &&
      next > 0 &&
      (named || /^[小老阿]$/.test(b[next - 1])) &&
      a[start - 1] === b[next - 1]
    ) {
      alias = a[start - 1] + alias
      term = b[next - 1] + term
    }
    const chinese =
      (named || /^[小老阿]/.test(term)) &&
      /^[\p{Script=Han}]{2,6}$/u.test(term) &&
      !/[一二三四五六七八九十零〇年月日点时周天不没别]/.test(term + alias)
    // Only propose literal changes. Never infer missing names from intent or rewrite times.
    if (
      (chinese || /^[a-z][a-z0-9._+#-]{1,47}$/i.test(term)) &&
      /^[\p{Script=Han}a-zA-Z][\p{Script=Han}a-zA-Z0-9._+#-]{1,23}$/u.test(alias) &&
      !/^(?:明天|后天|今天|昨天|上午|下午|周[一二三四五六日]|不要|取消|不用|需要)$/.test(alias) &&
      before.includes(alias) &&
      after.includes(term) &&
      wordKey(alias) !== wordKey(term)
    )
      pairs.push({ alias, term })
  }
  return pairs.slice(0, 12)
}

function searchVocabulary(pairs: Correction[], words: Word[]) {
  const events: Trace['events'] = []
  const occupied = new Set(words.flatMap(spellings))
  const available: Correction[] = []
  for (const pair of pairs) {
    const keys = [wordKey(pair.term), wordKey(pair.alias)]
    const hit = keys.some((key) => occupied.has(key))
    events.push({
      tool: 'search_vocabulary',
      detail: pair.alias + ' → ' + pair.term + (hit ? ' · 已有相同词或别名' : ' · 可提议'),
    })
    if (!hit) {
      available.push(pair)
      keys.forEach((key) => occupied.add(key))
    }
  }
  return { available, events }
}

type ReadWords = () => Promise<Word[]>
const State = Annotation.Root({
  before: Annotation<string>(),
  after: Annotation<string>(),
  pairs: Annotation<Correction[]>(),
  candidates: Annotation<Correction[]>(),
  events: Annotation<Trace['events']>(),
  summary: Annotation<string>(),
  calls: Annotation<number>(),
})
const Context = z.object({ tools: z.array(z.string()), readWords: z.custom<ReadWords>() })

// Keep extraction deterministic. Run one account-scoped lookup for the whole batch.
const vocabulary = new StateGraph({ state: State, context: Context })
  .addNode('extract', ({ before, after }, { context }) => {
    const pairs = replacements(before, after)
    if (!pairs.length) return { summary: '未发现明确的名称纠错。其他词语可以手动添加。' }
    if (!context!.tools.includes('search_vocabulary'))
      return { summary: '查询词库权限已关闭，无法查重。' }
    return { pairs }
  })
  .addNode('search_vocabulary', async ({ pairs }, { context }) => {
    const { readWords, tools } = context!
    const { available, events } = searchVocabulary(pairs, await readWords())
    const result = { calls: 1, events }
    if (!available.length) return { ...result, summary: '词或别名已存在，可编辑原词条。' }
    if (!tools.includes('propose_word')) return { ...result, summary: '提议新词权限已关闭。' }
    return { ...result, pairs: available }
  })
  .addNode('propose_word', ({ pairs, events }) => ({
    candidates: pairs,
    events: [
      ...events,
      ...pairs.map(({ alias, term }) => ({ tool: 'propose_word', detail: alias + ' → ' + term })),
    ],
    summary: '发现 ' + pairs.length + ' 个候选，需本人确认。',
    calls: 2,
  }))
  .addEdge(START, 'extract')
  .addConditionalEdges('extract', ({ summary }) => (summary ? END : 'search_vocabulary'), [
    END,
    'search_vocabulary',
  ])
  .addConditionalEdges('search_vocabulary', ({ summary }) => (summary ? END : 'propose_word'), [
    END,
    'propose_word',
  ])
  .addEdge('propose_word', END)
  .compile()

export const vocabularyFlow = () => describeGraph(vocabulary)

export async function runVocabulary(
  agent: Profile,
  before: string,
  after: string,
  readWords: ReadWords,
  path?: string[],
): Promise<Analysis> {
  const { candidates, events, summary, calls } = await vocabulary.invoke(
    { before, after, calls: 0, events: [], candidates: [] },
    { context: { tools: agent.tools, readWords }, callbacks: recordNodes(path) },
  )
  return {
    candidates,
    trace: { name: agent.name, input: before + ' → ' + after, summary, events, calls },
  }
}

// Prefer longer aliases at a shared start. Keep the original text until the user applies a suggestion.
export function suggestions(words: Word[], text: string) {
  const result: (Correction & { start: number })[] = []
  const aliases = words
    .filter((w) => w.confirmed)
    .flatMap((w) => w.aliases.map((alias) => ({ term: w.term, alias })))
    .sort((a, b) => b.alias.length - a.alias.length)
  for (let i = 0; i < text.length && result.length < 12; i++) {
    const hit = aliases.find(
      ({ alias }) =>
        text.startsWith(alias, i) &&
        !(/[a-z0-9]/i.test(alias[0]) && /[a-z0-9]/i.test(text[i - 1] ?? '')) &&
        !(/[a-z0-9]/i.test(alias.at(-1)!) && /[a-z0-9]/i.test(text[i + alias.length] ?? '')),
    )
    if (!hit) continue
    result.push({ ...hit, start: i })
    i += hit.alias.length - 1
  }
  return result
}
