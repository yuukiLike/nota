import EventKit
import React
import UserNotifications

@objcMembers final class NotaApple: NSObject {
  private let store = EKEventStore()
  private let notifications = UNUserNotificationCenter.current()

  func requestAccess(_ calendar: Bool, resolve: @escaping RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
    let completion: EKEventStoreRequestAccessCompletionHandler = { allowed, _ in resolve(allowed) }
    if #available(iOS 17, *) {
      if calendar {
        store.requestFullAccessToEvents(completion: completion)
      } else {
        store.requestFullAccessToReminders(completion: completion)
      }
    } else {
      store.requestAccess(to: calendar ? .event : .reminder, completion: completion)
    }
  }

  func defaultCalendar(_ resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
    guard let calendar = store.defaultCalendarForNewEvents else {
      return reject("calendar", "请设置默认日历。", nil)
    }
    resolve(["id": calendar.calendarIdentifier, "allowsModifications": calendar.allowsContentModifications])
  }

  func saveEvent(_ list: String, title: String, start: Double, end: Double, alarmMinutes: Double,
                 resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
    guard let calendar = store.calendar(withIdentifier: list), calendar.allowsContentModifications else {
      return reject("calendar", "默认日历不可写。", nil)
    }
    let event = EKEvent(eventStore: store)
    event.calendar = calendar
    event.title = title
    event.timeZone = TimeZone(identifier: "Asia/Shanghai")
    event.startDate = Date(timeIntervalSince1970: start / 1000)
    event.endDate = Date(timeIntervalSince1970: end / 1000)
    if alarmMinutes != 0 { event.addAlarm(EKAlarm(relativeOffset: alarmMinutes * 60)) }
    do {
      try store.save(event, span: .thisEvent)
      resolve(event.eventIdentifier ?? "")
    } catch { reject("event", "日程保存失败。", error) }
  }

  func saveReminder(_ title: String, due: Double, resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
    guard let list = store.defaultCalendarForNewReminders(), list.allowsContentModifications else {
      return reject("list", "默认提醒清单不可写。", nil)
    }
    let item = EKReminder(eventStore: store)
    item.calendar = list
    item.title = title
    if due != 0 {
      let date = Date(timeIntervalSince1970: due / 1000)
      let fields: Set<Calendar.Component> = [.year, .month, .day, .hour, .minute, .second, .timeZone]
      let parts = Calendar(identifier: .gregorian).dateComponents(fields, from: date)
      item.startDateComponents = parts
      item.dueDateComponents = parts
      item.addAlarm(EKAlarm(absoluteDate: date))
    }
    do {
      try store.save(item, commit: true)
      resolve(item.calendarItemIdentifier)
    } catch { reject("reminder", "提醒事项保存失败。", error) }
  }

  func hasItem(_ calendar: Bool, id: String, resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
    if calendar {
      resolve(store.event(withIdentifier: id)?.eventIdentifier == id)
    } else {
      resolve(store.calendarItem(withIdentifier: id) is EKReminder)
    }
  }

  func notificationPermission(_ request: Bool, resolve: @escaping RCTPromiseResolveBlock,
                              reject: @escaping RCTPromiseRejectBlock) {
    notifications.getNotificationSettings { settings in
      if settings.authorizationStatus == .notDetermined && request {
        self.notifications.requestAuthorization(options: [.alert, .sound]) { _, error in
          if let error { return reject("permission", "通知权限请求失败。", error) }
          self.notificationPermission(false, resolve: resolve, reject: reject)
        }
      } else if settings.authorizationStatus == .notDetermined {
        resolve("undecided")
      } else {
        let allowed = settings.authorizationStatus == .authorized && settings.alertSetting != .disabled
        resolve(allowed ? "allowed" : "denied")
      }
    }
  }

  func pendingNotifications(_ resolve: @escaping RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
    notifications.getPendingNotificationRequests { resolve($0.map(\.identifier)) }
  }

  func scheduleNotification(_ id: String, title: String, at: Double,
                            resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    let content = UNMutableNotificationContent()
    content.title = "Nota 提醒"
    content.body = title
    content.sound = .default
    let delay = at / 1000 - Date().timeIntervalSince1970
    guard delay > 0 else { return reject("expired", "提醒时间已过。", nil) }
    let trigger = UNTimeIntervalNotificationTrigger(timeInterval: delay, repeats: false)
    notifications.add(UNNotificationRequest(identifier: id, content: content, trigger: trigger)) { error in
      if let error { return reject("schedule", "无法设置通知。", error) }
      resolve(nil)
    }
  }

  func cancelNotification(_ id: String, resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
    notifications.removePendingNotificationRequests(withIdentifiers: [id])
    resolve(nil)
  }

  func dismissDelivered(_ prefix: String, resolve: @escaping RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
    notifications.getDeliveredNotifications { list in
      let ids = list.map(\.request.identifier).filter { $0.hasPrefix(prefix) }
      self.notifications.removeDeliveredNotifications(withIdentifiers: ids)
      resolve(nil)
    }
  }
}
