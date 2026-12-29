export const compact = (text: string) => text.normalize('NFKC').replace(/\s/g, '')

const refusal = '(?:不(?:需要|用|要|必|想|打算)?|无[需须]|别|禁止|没必要)(?:再|帮我|给我|替我|为我)*'
const todo = '(?:一条|一个)?(?:普通)?待办'
const recordOnly =
  /(?:只|仅仅?)(?:要|需|需要|想)?(?:给我|帮我)?(?:做|作|进行|写)?(?:一?个|一条)?(?:记|笔记|查|搜|检索)/
const noTodo = new RegExp(refusal + '(?:建|创建|添加|新[增建]|' + todo + ')')
const noReminder = new RegExp(refusal + '(?:(?:收到|设置?)?(?:提醒|通知)我?|发通知|设|定闹钟)')
export const explicitTodo = new RegExp('(?:建|添加|新增)[^，。！？,!?]*待办|(?:要|做)' + todo)

// Strip standalone instructions but keep constraints inside a task, e.g. “不要通知经理”.
const end = '(?=[，,。！!]|$)'
const reminderDirective = new RegExp(noReminder.source + end)
const todoDirective = new RegExp('(?:我?想|只|帮我)?(?:要|做|建|创建|添加|新增)' + todo + end)
export function todoSubject(input: string) {
  return input
    .replace(reminderDirective, '')
    .replace(todoDirective, '')
    .replace(/^(?:[，,]|请|帮我|创建|建|添加|一条|一个|提醒我)+/, '')
    .replace(/(?:的?待办)?[，,。！!]*$/, '')
    .trim()
}

// Distinguish a refusal to create a task from a constraint on the task itself.
// “先别发消息” still allows the requested draft. “提醒我不要忘记” asks for a reminder.
export function refusesAction(input: string, action: 'todo' | 'reminder'): boolean {
  const text = compact(input)
  if (recordOnly.test(text) || noTodo.test(text)) return true
  // “要待办，不要提醒” authorizes only the explicitly requested todo.
  if (noReminder.test(text)) return action !== 'todo' || !explicitTodo.test(text) || !todoSubject(text)
  // “不需要买机票” contains the positive trigger “需要买”. An explicit reminder
  // or todo can still be about avoiding an action, e.g. “提醒我别买重复票”.
  if (/提醒我|通知我|待办/.test(text)) return false
  return /(?:不(?:需要|用|要|必|想|打算)?|无[需须]|别)(?:再|先|帮我)?(?:买|订|联系|准备|取|送)/.test(
    text,
  )
}
