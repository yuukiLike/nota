import type { Model, Note } from '../types.ts'

const units = /\d+\s*(?:套|束|件|箱|台|包|本|个|支|份)/g
const numbers = (s: string) => s.match(units) ?? []
function call(name: string, args: object) {
  return {
    message: {
      tool_calls: [
        {
          id: 'demo-' + name,
          type: 'function' as const,
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    },
  }
}
const answer = (content: string) => ({ message: { content } })
function project(input: string) {
  const stripped = input.replace(
    /^(请|帮我|按|按照|查询|查一?下|搜索|关于|查查|找找|查|找|之前的|我想知道)+/,
    '',
  )
  return (
    stripped.split(/试单|项目|上次|之前|最后|最初|最终|的|有几|几套|相关|[？?，。]/)[0].trim() ||
    stripped
  )
}

// A deliberately small local stand-in. "legacy" exposes two typical mistakes for
// exercising the comparison UI. It never pretends to evaluate a model or prompt.
export function localModel(legacy = false): Model {
  return async (messages) => {
    const input = messages[1].content!
    const previous = messages.at(-1)!
    const denied =
      /(?:不(?:要|用)?|别|禁止)(?:再|帮我)?(?:建|创建|添加|新[增建]|设)|只(?:记|查|记录|查询)/.test(
        input,
      )
    const wantsTodo = !denied && /待办|提醒我|帮我(?:添加|建|创建|安排)/.test(input)
    const wantsHistory =
      /查|搜索|最后.*(?:定|几)|几套|之前|多少|历史|找找|上次|哪天/.test(input) && !/只记/.test(input)
    if (previous.role === 'tool') {
      const hits: Note[] = JSON.parse(previous.content!)
      if (!hits.length) return answer('没有找到可用原话，请补充项目名或提供具体内容。')
      const quantities = hits.map((n) => numbers(n.text).at(-1)).filter(Boolean)
      if (new Set(quantities).size > 1) return answer('查到多个数量，请先选择要引用的原话。')
      const note = hits[0]
      const amount = numbers(note.text).at(legacy ? 0 : -1)
      if (!wantsTodo) return answer(amount ? project(input) + '最终为 ' + amount + '。' : note.text)
      if (!amount) return answer('请补充待办的具体内容。')
      const action = input.match(/(?:一条|一个)(.+?)(?:的?待办|，|。|$)/)?.[1] || '跟进'
      return call('create_todo', {
        title: project(input) + ' · ' + action + ' ' + amount,
        source_ids: [note.id],
      })
    }
    if (wantsHistory) return call('search_notes', { query: project(input).slice(0, 80) })
    if (wantsTodo) {
      const title = input
        .replace(/^(?:请|帮我|创建|建|添加|一条|一个|提醒我)+/, '')
        .replace(/(?:的?待办)?[。！!]?$/, '')
      return call('create_todo', { title: title || input, source_ids: [] })
    }
    const amounts = numbers(input)
    if (amounts.length > 1)
      return answer(input.split(/先|[0-9]/)[0].trim() + '最终为 ' + amounts.at(legacy ? 0 : -1) + '。')
    return answer(input.replace(/[，。]?(?:只记一下|只记录)。?$/, '') || input)
  }
}
