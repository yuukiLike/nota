export const compact = (text: string) => text.normalize('NFKC').replace(/\s/g, '')

// Distinguish a refusal to create a task from a constraint on the task itself.
// “先别发消息” still allows the requested draft. “提醒我不要忘记” asks for a reminder.
export function refusesAction(input: string): boolean {
  const text = compact(input)
  if (
    /(?:只|仅仅?)(?:要|需|需要|想)?(?:给我|帮我)?(?:做|作|进行)?(?:个|一条)?(?:记|查|搜|检索)/.test(text)
  )
    return true
  const refusal =
    /(?:不(?:需要|用|要|必|想|打算)?|无[需须]|别|禁止|没必要)(?:再|帮我|给我|替我|为我)*(?:建|创建|添加|新[增建]|待办|提醒|通知|发通知|设|定闹钟)/
  if (refusal.test(text)) return true
  // “不需要买机票” contains the positive trigger “需要买”. An explicit reminder
  // or todo can still be about avoiding an action, e.g. “提醒我别买重复票”.
  if (/提醒我|通知我|待办/.test(text)) return false
  return /(?:不(?:需要|用|要|必|想|打算)?|无[需须]|别)(?:再|先|帮我)?(?:买|订|联系|准备|取|送)/.test(
    text,
  )
}
