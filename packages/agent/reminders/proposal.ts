import { compact, explicitTodo, refusesAction } from '../intent.ts'
import { parseReminder } from './time.ts'

// Tools propose only. The model may quote a time but cannot pick a replacement date or UTC instant.
export function reminderProposal(
  input: string,
  time: string,
  now: Date,
  draft: { title: string; sourceIds: string[] },
): { question: string } | { title: string; sourceIds: string[]; remindAt: string } {
  if (refusesAction(input, 'reminder')) return { question: '已保留原话，没有设置提醒。' }
  if (explicitTodo.test(compact(input))) return { question: '你要创建普通待办吗？没有设置提醒。' }
  const clock = parseReminder(input, now)
  if (!clock || clock.due <= now || compact(time) !== compact(clock.fragment))
    return { question: '请补充一个明确的未来提醒时间，例如明天上午九点（上海时间）。' }
  return { ...draft, remindAt: clock.due.toISOString() }
}
