import * as Notifications from 'expo-notifications'
import { ReminderScheduler, waitForCleanup } from './reminders'

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
})

export const reminders = new ReminderScheduler({
  async permission(request) {
    let status = await Notifications.getPermissionsAsync()
    if (request && !status.granted && status.canAskAgain) {
      status = await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowSound: true, allowBadge: false },
      })
    }
    if (status.granted && status.ios?.allowsAlert !== false) return 'allowed'
    return status.status === 'undetermined' ? 'undecided' : 'denied'
  },
  async pending() {
    return (await Notifications.getAllScheduledNotificationsAsync()).map((n) => n.identifier)
  },
  async schedule(identifier, title, date) {
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: { title: 'Nota 提醒', body: title, sound: 'default' },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date },
    })
  },
  cancel: Notifications.cancelScheduledNotificationAsync,
  async dismissDelivered(prefix) {
    const visible = await Notifications.getPresentedNotificationsAsync()
    await waitForCleanup(
      visible
        .filter(({ request }) => request.identifier.startsWith(prefix))
        .map(({ request }) => Notifications.dismissNotificationAsync(request.identifier)),
    )
  },
})
