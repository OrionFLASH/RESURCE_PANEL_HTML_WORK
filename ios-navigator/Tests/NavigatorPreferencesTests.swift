import XCTest
@testable import Navigator

final class NavigatorPreferencesTests: XCTestCase {
    func testPreferencesPersistWithoutTouchingBoardData() throws {
        let name = "NavigatorPreferencesTests.\(UUID())"
        let store = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { store.removePersistentDomain(forName: name) }
        XCTAssertFalse(NavigatorPreferences(store: store).showClosed)
        NavigatorPreferences(store: store).showClosed = true
        XCTAssertTrue(NavigatorPreferences(store: store).showClosed)
    }
}
