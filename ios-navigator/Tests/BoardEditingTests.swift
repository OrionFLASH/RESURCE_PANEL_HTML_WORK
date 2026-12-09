import XCTest
@testable import Navigator

final class BoardEditingTests: XCTestCase {
    func testEditingPreservesIdentityAndRunningIntervalAcrossReload() throws {
        var board = Board()
        let task = board.add("Задача")
        let stage = try XCTUnwrap(board.addStage("Этап", to: task))
        let start = Date(timeIntervalSince1970: 1_000)
        board.transition(stage, in: task, to: .active, at: start)
        XCTAssertTrue(board.editTask(task, title: "  Новый заголовок ", details: "Описание"))
        XCTAssertTrue(board.editStage(stage, in: task, title: "Новый этап", description: "Шаги"))
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: url) }
        try board.save(to: url)
        let restored = try Board.load(from: url)
        let item = try XCTUnwrap(restored.tasks.first)
        XCTAssertEqual(item.id, task)
        XCTAssertEqual(item.title, "Новый заголовок")
        XCTAssertEqual(item.details, "Описание")
        XCTAssertEqual(item.stages.first?.id, stage)
        XCTAssertEqual(item.stages.first?.title, "Новый этап")
        XCTAssertEqual(item.stages.first?.description, "Шаги")
        XCTAssertEqual(item.stages.first?.lane, .active)
        XCTAssertEqual(item.stages.first?.intervals, [.init(start: start, end: nil)])
    }

    func testInvalidEditLeavesBoardUnchanged() {
        var board = Board()
        let task = board.add("Задача")
        let original = board
        XCTAssertFalse(board.editTask(task, title: "  ", details: "Нет"))
        XCTAssertFalse(board.editStage(UUID(), in: task, title: "Не существует", description: ""))
        XCTAssertEqual(board, original)
    }
}
