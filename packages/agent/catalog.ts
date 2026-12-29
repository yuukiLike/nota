import type { CalendarEvent } from './types.ts'

// The browser, model adapter and runtime use the same public tool contracts.
// Implementations and the current account stay on the server.
export type Capability = {
  id: string
  label: string
  description: string
  access: 'read' | 'propose'
  properties: Record<string, { type: string; items?: { type: string }; description?: string }>
}
export const noteTools: Capability[] = [
  {
    id: 'search_notes',
    label: '检索原话',
    description: '仅当需要用户的历史记录时，按简短项目名检索本人已核对的原话。普通问答不使用。',
    access: 'read',
    properties: {
      query: {
        type: 'string',
        description: '品名、客户或项目等短关键词。仅在明确回顾最近记录且未指定主题时填空字符串。',
      },
    },
  },
  {
    id: 'create_todo',
    label: '拟建待办',
    description: '向用户提议一条待确认的站内待办，不会直接写入。',
    access: 'propose',
    properties: {
      title: { type: 'string', description: '待办标题，最多 120 字' },
      source_ids: {
        type: 'array',
        items: { type: 'string' },
        description: '引用本次检索得到的记录 ID，直接拟建用空数组',
      },
    },
  },
  {
    id: 'set_reminder',
    label: '设置提醒',
    description: '按当前原话里的明确时刻拟定一次个人提醒，用户确认后由手机安排本机通知。',
    access: 'propose',
    properties: {
      title: { type: 'string', description: '提醒事项，最多 120 字' },
      time: {
        type: 'string',
        description: '照录用户说的日期和时刻，如明天上午九点半。不确定时填空字符串',
      },
      source_ids: {
        type: 'array',
        items: { type: 'string' },
        description: '引用本次检索得到的记录 ID，直接拟建用空数组',
      },
    },
  },
  {
    id: 'create_calendar_event',
    label: '拟建日程',
    description: '按当前原话拟定待确认的个人日历事件，时间和提前提醒均由系统核对，不发送邀请。',
    access: 'propose',
    properties: {
      title: { type: 'string', description: '日程事项，最多 120 字，不含日期、时间或提醒设置' },
      source_ids: {
        type: 'array',
        items: { type: 'string' },
        description: '引用本次检索得到的记录 ID，直接拟建用空数组',
      },
    },
  },
]

export const wordTools: Capability[] = [
  {
    id: 'search_vocabulary',
    label: '查询词库',
    access: 'read',
    description: '在本账号查找规范词和别名。提取候选时同时检查待确认项，校对时仅使用已收录词条。',
    properties: {
      query: { type: 'string', description: '待查询的词、别名或待校对文本' },
    },
  },
  {
    id: 'propose_word',
    label: '提议新词',
    access: 'propose',
    description: '仅提议本次纠错中出现且尚未收录的词对。需要本人核对后才用于校对。',
    properties: {
      term: { type: 'string', description: '用户纠正后的规范写法' },
      alias: { type: 'string', description: '纠正前的转写片段' },
    },
  },
]
export const catalog = [...noteTools, ...wordTools]

const display = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

export function formatCalendar(
  { startAt, endAt, alarmMinutesBefore: lead }: CalendarEvent,
  defaultEnd = false,
) {
  const schedule =
    display.formatRange(new Date(startAt), new Date(endAt)) +
    '（上海时间' +
    (defaultEnd ? '，默认一小时' : '') +
    '）'
  if (!lead) return schedule
  return schedule + '，提前 ' + formatLead(lead) + '提醒'
}

export function formatLead(minutes: number) {
  if (minutes % 1440 === 0) return minutes / 1440 + ' 天'
  if (minutes % 60 === 0) return minutes / 60 + ' 小时'
  return minutes + ' 分钟'
}

export const vocabularyAgent: Profile = {
  id: 'vocabulary',
  name: '词库助手',
  prompt:
    '从转写纠错中提取英文词名和有明确称谓的中文名称，查重后交给本人确认。普通时间和数量改动不提议。',
  rounds: 2,
  tools: wordTools.map((t) => t.id),
}
export const categories = ['通用', '项目', '人名', '地名', '产品', '术语'] as const
export type Word = {
  id: string
  term: string
  aliases: string[]
  category: (typeof categories)[number]
  context: string
  source: 'manual' | 'correction'
  confirmed: boolean
  revision: number
  updated: string
}
export type Correction = { term: string; alias: string }
export type Analysis = { trace: Trace; candidates: Correction[] }

export type Profile = { id: string; name: string; prompt: string; rounds: number; tools: string[] }
export type Workspace = { revision: number; active: string; agents: Profile[] }
export type Flow = {
  nodes: string[]
  edges: { source: string; target: string; conditional: boolean }[]
}
export type Workflows = { notes: Flow; vocabulary: Flow }
export type Trace = {
  name: string
  input: string
  summary: string
  events: { tool: string; detail: string }[]
  calls: number
  path?: string[]
  error?: boolean
}
