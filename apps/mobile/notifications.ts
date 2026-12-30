import { ReminderScheduler } from './reminders'
import NativeApple from './specs/NativeApple'

export const reminders = new ReminderScheduler({
  async permission(request) {
    const status = await NativeApple.notificationPermission(request)
    if (status === 'allowed' || status === 'undecided') return status
    return 'denied'
  },
  pending: () => NativeApple.pendingNotifications(),
  schedule: (id, title, date) => NativeApple.scheduleNotification(id, title, date.getTime()),
  cancel: (id) => NativeApple.cancelNotification(id),
  dismissDelivered: (prefix) => NativeApple.dismissDelivered(prefix),
})
