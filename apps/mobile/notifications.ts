import type { ReminderScheduler } from './reminders'

// Metro resolves notifications.ios.ts on iOS. Other platforms keep server-side reminders only.
export const reminders: ReminderScheduler | undefined = undefined
