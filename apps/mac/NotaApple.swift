import AppKit
import EventKit
import Foundation

private struct Reply: Encodable {
    let status: String
    var id: String?
    var message: String?

    static func failed(_ reason: String) -> Reply { Reply(status: "failed", message: reason) }
    static let uncertain = Reply(status: "uncertain", message: "未能核实写入结果，请在 Apple 中核对，勿重复添加。")
}

@main
private struct NotaApple {
    static func main() async {
        let response: Reply
        if let line = readLine(), let request = try? JSONDecoder().decode(Request.self, from: Data(line.utf8)) {
            response = await run(request)
        } else {
            response = .failed("请求格式无效。")
        }
        let data = try! JSONEncoder().encode(response)
        print(String(decoding: data, as: UTF8.self))
    }

    // Never enumerate unrelated events. A missing local identifier after sync
    // does not establish that a previous write failed.
    private static func verify(_ id: String, kind: EKEntityType, store: EKEventStore) -> Reply {
        guard !id.isEmpty, let item = store.calendarItem(withIdentifier: id),
              kind == .event ? item is EKEvent : item is EKReminder else { return .uncertain }
        return Reply(status: "saved", id: id)
    }

    @MainActor
    private static func run(_ request: Request) async -> Reply {
        let kind = request.kind
        if request.action == .verify {
            guard let id = request.id, !id.isEmpty,
                  EKEventStore.authorizationStatus(for: kind) == .fullAccess else { return .uncertain }
            return verify(id, kind: kind, store: EKEventStore())
        }
        guard request.id == nil, !request.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              request.title.rangeOfCharacter(from: .controlCharacters) == nil,
              let schedule = Schedule(request) else { return .failed("请检查事项名称和时间。") }
        guard !schedule.expired else { return .failed("日程或提醒时间已过。") }

        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        let store = EKEventStore()
        guard await store.authorize(kind) else {
            return .failed("未获得访问权限，请在系统设置中允许访问后重试。")
        }
        guard let target = store.destination(kind), target.allowsContentModifications else {
            return .failed("没有可写的默认日历或清单，请先在系统中设置。")
        }
        let destinationID = target.calendarIdentifier
        let name = target.title
        let account = target.source?.title ?? ""
        // Only the signed-in Mac calendar button confirms the destination on the web.
        if request.action != .addCalendar || kind != .event {
            let label = kind == .event ? "日历" : "清单"
            let alert = NSAlert()
            alert.messageText = kind == .event ? "添加到 Apple 日历？" : "存入 Apple 提醒事项？"
            alert.informativeText = [
                request.title, schedule.summary, "",
                "默认\(label)　\(name)", account.isEmpty ? "" : "账户　\(account)",
                "此\(label)可能已共享。仅导出一次，后续改动请分别更新。"
            ].joined(separator: "\n")
            let cancel = alert.addButton(withTitle: "取消")
            cancel.keyEquivalent = "\r"
            alert.addButton(withTitle: "确认写入").keyEquivalent = ""
            alert.window.defaultButtonCell = cancel.cell as? NSButtonCell
            app.activate()
            guard alert.runModal() == .alertSecondButtonReturn else { return .failed("已取消，未写入 Apple。") }
        }

        guard !schedule.expired else { return .failed("日程或提醒时间已过。") }
        guard let current = store.destination(kind), current.allowsContentModifications,
              current.calendarIdentifier == destinationID, current.title == name,
              (current.source?.title ?? "") == account else {
            return .failed("默认日历或清单已更改，请重新确认。")
        }
        do {
            let id = try schedule.save(request.title, to: current, in: store)
            return verify(id, kind: kind, store: store)
        } catch {
            return .uncertain
        }
    }
}
