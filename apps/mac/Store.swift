import AppKit
import EventKit
import Foundation

struct Request: Decodable {
    enum Action: String, Decodable { case write, verify, addCalendar }
    struct Event: Decodable {
        let startAt: String
        let endAt: String
        let alarmMinutesBefore: Int?
    }
    let action: Action
    let title: String
    let remindAt: String?
    let calendar: Event?
    let id: String?

    var kind: EKEntityType { calendar == nil ? .reminder : .event }
}

private let shanghai = TimeZone(identifier: "Asia/Shanghai")!

private func parseTime(_ input: String) -> Date? {
    let parser = ISO8601DateFormatter()
    parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let date = parser.date(from: input) { return date }
    parser.formatOptions = [.withInternetDateTime]
    return parser.date(from: input)
}

private func clock(_ date: Date) -> String {
    let formatter = DateFormatter()
    formatter.calendar = Calendar(identifier: .gregorian)
    formatter.locale = Locale(identifier: "zh_CN")
    formatter.timeZone = shanghai
    formatter.dateFormat = "yyyy/MM/dd HH:mm"
    return formatter.string(from: date)
}

private func advance(_ minutes: Int) -> String {
    if minutes % 1440 == 0 { return "\(minutes / 1440) 天" }
    if minutes % 60 == 0 { return "\(minutes / 60) 小时" }
    return "\(minutes) 分钟"
}

// The same parsed times drive the confirmation dialog and the actual write.
enum Schedule {
    case reminder(Date?)
    case event(start: Date, end: Date, lead: Int?)

    init?(_ request: Request) {
        if let event = request.calendar {
            guard request.remindAt == nil,
                  let start = parseTime(event.startAt), let end = parseTime(event.endAt),
                  end > start, (event.alarmMinutesBefore ?? 1) > 0 else { return nil }
            self = .event(start: start, end: end, lead: event.alarmMinutesBefore)
        } else if let stamp = request.remindAt {
            guard let due = parseTime(stamp) else { return nil }
            self = .reminder(due)
        } else {
            self = .reminder(nil)
        }
    }

    var expired: Bool {
        switch self {
        case .reminder(let due): return due.map { $0 <= Date() } ?? false
        case .event(let start, _, let lead):
            return start.addingTimeInterval(-TimeInterval(lead ?? 0) * 60) <= Date()
        }
    }

    var summary: String {
        switch self {
        case .reminder(nil): return "未设置到期时间或通知"
        case .reminder(let due?): return "到期并提醒　\(clock(due))（上海时间）"
        case .event(let start, let end, let lead):
            let alarm = lead.map { "提前 \(advance($0))提醒，\(clock(start.addingTimeInterval(-TimeInterval($0) * 60)))" }
                ?? "未设提前提醒"
            return "\(clock(start)) 至 \(clock(end))（上海时间）\n\(alarm) · 不发送邀请"
        }
    }

    func save(_ title: String, to calendar: EKCalendar, in store: EKEventStore) throws -> String {
        switch self {
        case .event(let start, let end, let lead):
            let event = EKEvent(eventStore: store)
            event.calendar = calendar
            event.title = title
            event.timeZone = shanghai
            event.startDate = start
            event.endDate = end
            event.alarms = lead.map { [EKAlarm(relativeOffset: -TimeInterval($0) * 60)] } ?? []
            try store.save(event, span: .thisEvent, commit: true)
            return event.calendarItemIdentifier
        case .reminder(let due):
            let reminder = EKReminder(eventStore: store)
            reminder.calendar = calendar
            reminder.title = title
            if let due {
                var gregorian = Calendar(identifier: .gregorian)
                gregorian.timeZone = shanghai
                let parts = gregorian.dateComponents(
                    [.calendar, .timeZone, .year, .month, .day, .hour, .minute, .second], from: due
                )
                reminder.startDateComponents = parts
                reminder.dueDateComponents = parts
                reminder.alarms = [EKAlarm(absoluteDate: due)]
            }
            try store.save(reminder, commit: true)
            return reminder.calendarItemIdentifier
        }
    }
}

extension EKEventStore {
    @MainActor
    func authorize(_ kind: EKEntityType) async -> Bool {
        if Self.authorizationStatus(for: kind) == .fullAccess { return true }
        let granted = try? await (kind == .event
            ? requestFullAccessToEvents()
            : requestFullAccessToReminders())
        return granted == true
    }

    func destination(_ kind: EKEntityType) -> EKCalendar? {
        kind == .event ? defaultCalendarForNewEvents : defaultCalendarForNewReminders()
    }
}
