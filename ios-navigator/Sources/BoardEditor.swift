import SwiftUI

struct BoardEditor: View {
    @Environment(\.dismiss) private var dismiss
    let heading: String
    @State var title: String
    @State var details: String
    let save: (String, String) -> Bool

    var body: some View {
        NavigationStack {
            Form {
                Section("Название") {
                    HStack { TextField("Название", text: $title); DictationButton(value: $title) }
                }
                Section("Описание") {
                    TextField("Описание", text: $details, axis: .vertical).lineLimit(4...10)
                    DictationButton(value: $details).accessibilityLabel("Продиктовать описание")
                }
            }
            .navigationTitle(heading)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Отмена") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Сохранить") { if save(title, details) { dismiss() } }
                        .disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }
}
