import type { Analysis, Correction, Profile, Trace, Word } from './catalog.ts'
export { vocabularyFlow } from './flows.ts'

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

// Only the server-supplied reader can access this account's words, once per batch.
export async function runVocabulary(
  agent: Profile,
  before: string,
  after: string,
  readWords: () => Promise<Word[]>,
  path?: string[],
): Promise<Analysis> {
  const events: Trace['events'] = []
  const finish = (summary: string, calls: number, candidates: Correction[] = []): Analysis => ({
    candidates,
    trace: { name: agent.name, input: before + ' → ' + after, summary, events, calls },
  })

  path?.push('extract')
  const pairs = replacements(before, after)
  if (!pairs.length) return finish('未发现明确的名称纠错。', 0)
  if (!agent.tools.includes('search_vocabulary')) return finish('查询词库权限已关闭，无法查重。', 0)

  path?.push('search_vocabulary')
  const matches = searchVocabulary(pairs, await readWords())
  events.push(...matches.events)
  const candidates = matches.available
  if (!candidates.length) return finish('已识别过这些名称，无需重复提议。', 1)
  if (!agent.tools.includes('propose_word')) return finish('提议新词权限已关闭。', 1)

  path?.push('propose_word')
  for (const { alias, term } of candidates)
    events.push({ tool: 'propose_word', detail: alias + ' → ' + term })
  return finish('发现 ' + candidates.length + ' 个候选，需本人确认。', 2, candidates)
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
