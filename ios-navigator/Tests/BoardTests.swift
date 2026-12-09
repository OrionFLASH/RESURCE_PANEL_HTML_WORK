import XCTest
@testable import Navigator

final class BoardTests: XCTestCase {
    func testStagesRunIndependentlyWithinAndAcrossTasks() {
        var board = Board()
        let task = board.add("Задача")
        let a = board.addStage("Первый", to: task)
        let b = board.addStage("Второй", to: task)
        let other = board.add("Другая задача")
        let c = board.addStage("Третий", to: other)
        let now = Date(timeIntervalSince1970: 200)
        board.transition(a, in: task, to: .active, at: now)
        board.transition(b, in: task, to: .active, at: now.addingTimeInterval(20))
        board.transition(c, in: other, to: .active, at: now.addingTimeInterval(30))
        XCTAssertEqual(board.tasks[0].stages[0].lane, .active)
        XCTAssertNil(board.tasks[0].stages[0].intervals[0].end)
        XCTAssertEqual(board.tasks[0].stages[1].lane, .active)
        XCTAssertEqual(board.tasks[1].stages[0].lane, .active)
        board.transition(a, in: task, to: .waiting, at: now.addingTimeInterval(40))
        XCTAssertEqual(board.tasks[0].stages[0].intervals[0].end, now.addingTimeInterval(40))
        XCTAssertNil(board.tasks[0].stages[1].intervals[0].end)
        XCTAssertNil(board.tasks[1].stages[0].intervals[0].end)
        XCTAssertEqual(Set(board.tasks[0].lanes), [.active, .waiting])
    }

    func testLocalFileRoundTrip() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let url = folder.appendingPathComponent("board.json")
        var board = Board()
        let id = board.add("Сверить отчёт")
        XCTAssertEqual(board.tasks[0].lanes, [.inbox])
        _ = board.addStage("Подготовить", to: id)
        try board.save(to: url)
        XCTAssertEqual(try Board.load(from: url), board)
    }
}
