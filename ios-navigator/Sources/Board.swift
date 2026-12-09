import Foundation

struct Board: Codable, Equatable {
    enum Lane: String, Codable, CaseIterable {
        case inbox, ready, active, waiting, done, cancelled
    }

    struct Interval: Codable, Equatable {
        let start: Date
        var end: Date?
    }

    struct Stage: Codable, Equatable, Identifiable {
        let id: UUID
        var title: String
        var lane: Lane = .ready
        var intervals: [Interval] = []
        var description: String?

        init(title: String) { self.id = UUID(); self.title = title }
    }

    struct Task: Codable, Equatable, Identifiable {
        let id: UUID
        var title: String
        var stages: [Stage] = []
        var fallbackLane: Lane?
        var details: String?

        init(title: String) { self.id = UUID(); self.title = title }

        var lanes: [Lane] {
            stages.isEmpty ? [fallbackLane ?? .inbox] : Lane.allCases.filter { lane in stages.contains { $0.lane == lane } }
        }
    }

    private(set) var tasks: [Task] = []

    @discardableResult
    mutating func add(_ title: String) -> UUID {
        let task = Task(title: title)
        tasks.append(task)
        return task.id
    }

    @discardableResult
    mutating func addStage(_ title: String, to task: UUID) -> UUID? {
        guard let index = tasks.firstIndex(where: { $0.id == task }) else { return nil }
        let stage = Stage(title: title)
        tasks[index].stages.append(stage)
        return stage.id
    }

    mutating func transition(_ stage: UUID?, in task: UUID, to lane: Lane, at time: Date) {
        guard let i = tasks.firstIndex(where: { $0.id == task }),
              let j = tasks[i].stages.firstIndex(where: { $0.id == stage }) else { return }
        var item = tasks[i].stages[j]
        guard item.lane != lane else { return }
        if let last = item.intervals.last {
            guard time >= (last.end ?? last.start) else { return }
            if last.end == nil { item.intervals[item.intervals.count - 1].end = time }
        }
        if lane == .active { item.intervals.append(Interval(start: time, end: nil)) }
        item.lane = lane
        tasks[i].stages[j] = item
    }

    mutating func editTask(_ id: UUID, title: String, details: String) -> Bool {
        let title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty, let index = tasks.firstIndex(where: { $0.id == id }) else { return false }
        tasks[index].title = title
        tasks[index].details = details.trimmingCharacters(in: .whitespacesAndNewlines)
        return true
    }

    mutating func editStage(_ id: UUID, in task: UUID, title: String, description: String) -> Bool {
        let title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty, let i = tasks.firstIndex(where: { $0.id == task }),
              let j = tasks[i].stages.firstIndex(where: { $0.id == id }) else { return false }
        tasks[i].stages[j].title = title
        tasks[i].stages[j].description = description.trimmingCharacters(in: .whitespacesAndNewlines)
        return true
    }

    func save(to url: URL) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(self).write(to: url, options: .atomic)
    }

    static func load(from url: URL) throws -> Board {
        try JSONDecoder().decode(Board.self, from: Data(contentsOf: url))
    }
}
