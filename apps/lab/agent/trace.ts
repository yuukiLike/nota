import { InvalidOutput, runAgent } from 'nota:original'
import { localModel } from '../../../packages/agent/local.ts'
import type { Message, Model, Note, Result, Search } from '../../../packages/agent/types.ts'

export type Exercise = {
  input: string
  history: string
  tools: string[]
  rounds: number
}

const first: Exercise = {
  input: '按北辰试单最后定的数量，帮我建一条联系仓库备货的待办。',
  history: '北辰试单先做 30 套，改成 12 套。',
  tools: ['search_notes', 'create_todo'],
  rounds: 3,
}

export const examples = [
  { name: '先查原话，再拟建待办', setup: first },
  { name: '直接回答，不用工具', setup: { ...first, input: '订花先买 18 束，改成 8 束，只记录。' } },
  { name: '只查原话，不建待办', setup: { ...first, input: '北辰试单最后几套？别建待办。' } },
  { name: '直接拟建待办', setup: { ...first, input: '帮我建一条买电池的待办。' } },
  { name: '两条原话有冲突', setup: { ...first, history: first.history + '\n北辰试单最后定了 17 套。' } },
  { name: '没有可用的原话', setup: { ...first, history: '' } },
  { name: '拒绝未授权的工具', setup: { ...first, tools: ['search_notes'] } },
  { name: '只允许一轮调用', setup: { ...first, rounds: 1 } },
]

export type Kind =
  | 'start'
  | 'model'
  | 'check'
  | 'search'
  | 'append'
  | 'verify'
  | 'proposal'
  | 'answer'
  | 'error'
export type Range = [number, number]
export type Step = {
  kind: Kind
  label: string
  title: string
  text: string
  lines: Range
  data: unknown
  rows: [string, string][]
  messages: Message[]
  calls: number
}

const system = '你是 Nota。涉及历史先查原话。待办只生成提议，等用户确认。'
const failures: Record<string, [Range, string]> = {
  '此 Agent 未授权该工具': [
    [79, 81],
    '本地模拟模型仍然发出了请求。程序先查工具名单，发现没有授权就抛出错误。试试在「编辑输入」中重新勾选它。',
  ],
  超过工具调用上限: [
    [114, 114],
    '检索结果已经写回，但循环用完了可用轮数。把上限改为 2，模型就能再读一次消息。',
  ],
  拟建待办参数无效: [[104, 105], '工具要求标题为 1 到 120 个字符，引用最多 5 条。试试缩短待办标题。'],
  检索参数无效: [[90, 91], '关键词需要有实际内容，长度不能超过 80 个字符。'],
  拟建的引用缺失或未经检索: [[107, 109], '提议依赖历史时，必须附上本次检索得到的原话编号。'],
}

// Observe the original loop through its two injected functions. Copy the message
// array at each boundary because runAgent appends to the same array in place.
export async function record({ input, history, tools, rounds }: Exercise): Promise<Step[]> {
  const steps: Step[] = []
  const model = localModel()
  const notes = history
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((text, i) => ({ id: 'n' + (i + 1), text }))
  let messages: Message[] = []
  let calls = 0
  const add = (step: Omit<Step, 'messages' | 'calls'>) =>
    steps.push({ ...step, messages: messages.slice(), calls })
  function recordAppend() {
    if (steps.at(-1)?.kind !== 'search') return
    const [request, reply] = messages.slice(-2)
    add({
      kind: 'append',
      label: '写回消息',
      title: '把工具结果交给下一轮',
      text: '`messages.push` 追加两条消息。一条记录模型刚才要做什么，另一条记录工具查到了什么。随后 `continue` 让程序回到第 68 行。',
      lines: [96, 101],
      data: [request, reply],
      rows: [
        ['assistant', request.tool_calls![0].function.name],
        ['tool', reply.content!],
      ],
    })
  }
  const ask: Model = async (current, allowed) => {
    messages = current
    recordAppend()
    if (!calls)
      add({
        kind: 'start',
        label: '准备消息',
        title: '把规则和问题放进消息列表',
        text: 'Agent 先把系统规则和你的话放进 `messages`。这时模型还看不到历史原话，需要时再通过工具查找。',
        lines: [61, 67],
        data: messages.slice(),
        rows: messages.map((m) => [m.role, m.content!]),
      })
    calls++
    const turn = await model(current, allowed)
    const request = turn.message.tool_calls?.[0]
    const action = request?.function.name ?? ''
    const next = action === 'search_notes' ? '检索原话' : '拟建待办'
    const intro =
      calls === 1
        ? '每次执行 `ask`，模型只看到传入的消息。'
        : '循环又回到 `ask`。这次多了工具请求和检索结果，模型能读到新的依据了。'
    add({
      kind: 'model',
      label: calls === 1 ? '询问模型' : '再问模型',
      title: request ? '模型请求' + next : '模型给出文字回答',
      text:
        intro +
        (request
          ? '它用 `tool_calls` 提出请求，具体操作由程序执行。'
          : '这次没有请求工具，接下来可以直接返回。'),
      lines: [68, 72],
      data: turn.message,
      rows: request
        ? [
            ['工具名', action],
            ['参数', request.function.arguments],
          ]
        : [['content', turn.message.content ?? '']],
    })
    return turn
  }

  const search: Search = async (query) => {
    add({
      kind: 'check',
      label: '校验请求',
      title: '程序决定能不能调用工具',
      text: '先检查这轮只有一个请求，再核对工具权限。`JSON.parse` 把字符串变成对象，`safeParse` 检查关键词是否合法。',
      lines: [77, 91],
      data: { allowed: tools, query },
      rows: [
        ['请求的工具', 'search_notes'],
        ['已通过校验', 'query = ' + JSON.stringify(query)],
      ],
    })
    const hits: Note[] = notes
      .filter((note) => note.text.toLowerCase().includes(query.toLowerCase()))
      .slice(0, 5)
    add({
      kind: 'search',
      label: '检索原话',
      title: '用关键词查找历史记录',
      text: '这一步执行 `search(query)`。本页只查你填入的示例原话，最多返回 5 条。每条记录的编号都会放入 `found`，方便后面核对引用。',
      lines: [92, 95],
      data: { query, hits },
      rows: [
        ['查询词', query],
        ...(hits.length
          ? hits.map((n): [string, string] => [n.id, n.text])
          : [['命中 0 条', '没有匹配的原话。'] as [string, string]]),
      ],
    })
    return hits
  }

  let result: Result | undefined
  let failure = ''
  try {
    result = await runAgent(input, system, ask, search, { tools, rounds })
  } catch (err) {
    if (!(err instanceof InvalidOutput)) throw err
    failure = err.message
  }

  // The last search may run out of rounds before ask() is called again.
  recordAppend()
  if (failure) {
    const [lines, text] = failures[failure] ?? [[77, 87], '请求没有通过检查，程序停止执行。']
    add({
      kind: 'error',
      label: '停止执行',
      title: failure,
      text,
      lines,
      data: { error: failure, calls, tools, rounds },
      rows: [
        ['InvalidOutput', failure],
        ['调用次数', calls + ' / ' + rounds],
      ],
    })
  } else if (result?.proposal) {
    const { title, sourceIds } = result.proposal
    const cited = result.sources.filter((note) => sourceIds.includes(note.id))
    add({
      kind: 'verify',
      label: '核对引用',
      title: '检查待办有没有可靠的依据',
      text:
        '请求同样要通过权限检查。' +
        (sourceIds.length
          ? '程序用 `found.has` 逐个核对引用编号。它只能证明这条记录被查到过，标题里的数量仍需人来核对。'
          : '这条待办直接来自用户输入，没有查过历史，所以 `source_ids` 可以为空。'),
      lines: [103, 109],
      data: { title, source_ids: sourceIds, sources: result.sources },
      rows: [
        ['title', title],
        ['source_ids', JSON.stringify(sourceIds)],
      ],
    })
    add({
      kind: 'proposal',
      label: '返回提议',
      title: '交给用户确认，循环结束',
      text:
        '`return` 结束整个函数。返回值里的 `proposal` 是一份待确认草稿。本页不会写入待办。' +
        (cited.length ? '试试改动历史数量，再运行一次。' : '这条待办只用了一轮模型调用。'),
      lines: [110, 112],
      data: result,
      rows: [
        ['待确认', title],
        ['引用原话', cited.map((n) => n.text).join('\n') || '直接根据用户输入拟建'],
      ],
    })
  } else if (result) {
    add({
      kind: 'answer',
      label: '返回回答',
      title: '没有工具请求，直接结束',
      text:
        '`actions` 为空时，程序检查回答有没有文字，然后用 `return` 返回摘要。' +
        (result.events.length
          ? '这里不会生成待办，即使回答是一句追问，这次调用也已经结束。'
          : '这一次从头到尾都没有调用工具。'),
      lines: [73, 76],
      data: result,
      rows: [
        ['回答', result.summary],
        ['工具事件', result.events.length + ' 次'],
      ],
    })
  }
  return steps
}
