import Foundation

struct NavigatorPreferences {
    static let showClosedKey = "navigator.showClosed"
    let store: UserDefaults
    var showClosed: Bool {
        get { store.bool(forKey: Self.showClosedKey) }
        nonmutating set { store.set(newValue, forKey: Self.showClosedKey) }
    }
}
