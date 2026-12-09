import XCTest
@testable import Navigator

final class BoardLayoutTests: XCTestCase {
    func testPhoneShowsOnlySelectedStage() {
        XCTAssertEqual(BoardLayout.visibleLanes(["inbox", "ready", "active"], selected: "ready", wide: false), ["ready"])
    }

    func testTabletShowsTwoAdjacentStagesIncludingSelection() {
        XCTAssertEqual(BoardLayout.visibleLanes(["inbox", "ready", "active"], selected: "active", wide: true), ["ready", "active"])
    }
}
