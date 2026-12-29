// Opt-in only. Uses the same EventKit save code as the Mac helper.
// Never search the user's items or accept an identifier from a caller.
import AppKit
import EventKit
import Foundation

@main
private struct Check {
    static func matches(_ item: EKCalendarItem?, _ plan: Schedule) -> Bool {
        switch plan {
        case .reminder(let due):
            guard let reminder = item as? EKReminder else { return false }
            if due == nil { return reminder.dueDateComponents == nil && !reminder.hasAlarms }
            return reminder.dueDateComponents?.date == due
                && reminder.alarms?.count == 1 && reminder.alarms?.first?.absoluteDate == due
        case .event(let start, let end, let lead):
            guard let event = item as? EKEvent, let lead else { return false }
            return event.startDate == start && event.endDate == end && !event.hasAttendees
                && event.alarms?.count == 1 && event.alarms?.first?.relativeOffset == -Double(lead * 60)
        }
    }

    static func exercise(_ plan: Schedule, _ label: String, _ store: EKEventStore, _ target: EKCalendar) throws -> Bool {
        let title = "Nota 测试 · " + label + " · " + String(UUID().uuidString.prefix(8))
        let id = try plan.save(title, to: target, in: store)
        let reader = EKEventStore()
        let saved = reader.calendarItem(withIdentifier: id)
        let ok = saved?.title == title && matches(saved, plan)
        guard let item = store.calendarItem(withIdentifier: id), item.title == title,
              item.calendar.calendarIdentifier == target.calendarIdentifier else {
            print("请手动核对本次测试记录", title)
            return false
        }
        do {
            if let event = item as? EKEvent {
                try store.remove(event, span: .thisEvent, commit: true)
            } else if let reminder = item as? EKReminder {
                try store.remove(reminder, commit: true)
            } else { return false }
        } catch {
            print("清理失败，请核对", title)
            throw error
        }
        let removed = EKEventStore().calendarItem(withIdentifier: id) == nil
        print(label, "写入成功，读回校验", ok, "清理校验", removed)
        if !removed { print("请核对", title) }
        return ok && removed
    }

    @MainActor
    static func main() async {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        let store = EKEventStore()
        let when = Date(timeIntervalSince1970: (floor(Date().timeIntervalSince1970 / 60) + 4320) * 60)
        var passed = 0
        let calendarOnly = CommandLine.arguments.contains("--calendar")
        let kinds: [EKEntityType] = calendarOnly ? [.event] : [.reminder, .event]
        for kind in kinds {
            let label = kind == .event ? "日历" : "提醒事项"
            guard await store.authorize(kind) else {
                print(label, "未获访问权限，未写入")
                continue
            }
            guard let target = store.destination(kind), target.allowsContentModifications else {
                print(label, "没有可写的默认目标，未写入")
                continue
            }
            // Non-local lists can be shared. Display the destination only on this Mac.
            if target.source.sourceType != .local {
                let prompt = NSAlert()
                prompt.messageText = "允许 Nota 测试系统" + label + "？"
                prompt.informativeText = "默认目标　" + target.title + "（" + target.source.title + "）\n记录可能同步到其他设备或共享给其他人。只创建带「Nota 测试」标记的临时事项，读回后立即删除。不会发送邀请。"
                prompt.addButton(withTitle:"取消")
                prompt.addButton(withTitle:"测试并清理")
                app.activate()
                guard prompt.runModal() == .alertSecondButtonReturn else {
                    print(label, "已取消，未写入")
                    continue
                }
            }
            let samples: [(Schedule, String)] = kind == .event
                ? [(.event(start: when, end: when.addingTimeInterval(3600), lead: 1440), "提前一天的日程")]
                : [(.reminder(nil), "普通待办"), (.reminder(when), "定时提醒")]
            for (plan, name) in samples {
                do {
                    if try exercise(plan, name, store, target) { passed += 1 }
                } catch { print(name, "未完成", (error as NSError).domain, (error as NSError).code) }
            }
        }
        let total = calendarOnly ? 1 : 3
        print("Mac EventKit", passed, "/", total)
        if passed != total { exit(1) }
    }
}
