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
    description: '检索本人已核对的历史原话。按简短项目名查询。',
    access: 'read',
    properties: { query: { type: 'string', description: '项目关键词，最多 80 字' } },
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
]

export const catalog = noteTools
export type Profile = { id: string; name: string; prompt: string; rounds: number; tools: string[] }
export type Workspace = { revision: number; active: string; agents: Profile[] }
export type Trace = {
  name: string
  input: string
  summary: string
  events: { tool: string; detail: string }[]
  calls: number
  error?: boolean
}
