import { AppleWriter } from '@nota/client/apple'
import { eventKit } from './eventKit'
import NativeApple from './specs/NativeApple'
import NativeNota from './specs/NativeNota'

const driver = eventKit({
  async requestCalendarPermissionsAsync() {
    return { granted: await NativeApple.requestAccess(true) }
  },
  async requestRemindersPermissionsAsync() {
    return { granted: await NativeApple.requestAccess(false) }
  },
  getDefaultCalendarAsync: () => NativeApple.defaultCalendar(),
  createEventAsync: (id, event) =>
    NativeApple.saveEvent(
      id,
      event.title,
      event.startDate.getTime(),
      event.endDate.getTime(),
      event.alarms[0]?.relativeOffset ?? 0,
    ),
  createReminderAsync: (_, item) => NativeApple.saveReminder(item.title, item.dueDate?.getTime() ?? 0),
  async getEventAsync(id) {
    return (await NativeApple.hasItem(true, id)) ? { id } : {}
  },
  async getReminderAsync(id) {
    return (await NativeApple.hasItem(false, id)) ? { id } : {}
  },
})

export const apple = new AppleWriter(driver, {
  get: (key) => NativeNota.readSecret(key),
  set: (key, value) => NativeNota.writeSecret(key, value),
  remove: (key) => NativeNota.removeSecret(key),
})
