import SwiftUI

@main
struct NavigatorApp: App {
    var body: some Scene {
        WindowGroup { NavigatorScreen() }
    }
}

private struct NavigatorScreen: View {
    private enum DataMode: String, CaseIterable {
        case demo = "Демо", work = "Рабочие"
        var filename: String { self == .demo ? "demo-board.json" : "board.json" }
    }
    @State private var mode: DataMode = .demo
    @State private var board = Board()
    @State private var lane: Board.Lane = .inbox
    @State private var selectedTask: String?
    @State private var stageTitle = ""
    @State private var stageTask: UUID?
    @State private var addingStage = false
    @State private var loadFailed = false
    @State private var storageError: String?
    @State private var loaded = false
    @State private var settings = false
    private struct EditTarget: Identifiable {
        let id = UUID()
        let task: Board.Task
        let stage: Board.Stage?
    }
    @State private var editTarget: EditTarget?
    @AppStorage(NavigatorPreferences.showClosedKey) private var showClosed = false

    private var file: URL {
        URL.applicationSupportDirectory.appending(path: "Navigator/\(mode.filename)")
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Picker("Данные", selection: $mode) {
                    ForEach(DataMode.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)
                Button { settings = true } label: { Image(systemName: "gearshape").frame(width: 44, height: 44) }
                    .accessibilityLabel("Настройки")
            }
            .padding(.horizontal, 12)
            CompactBoard(lanes: columns, selectedLaneID: lane.rawValue, selectedTaskID: selectedTask,
                         onSelectLane: { lane = Board.Lane(rawValue: $0) ?? .inbox; selectedTask = nil },
                         onSelectTask: { selectedTask = $0 },
                         onQuickCreate: { request in
                             if let id = update({ $0.add(request.title) }) {
                                 lane = .inbox
                                 selectedTask = id.uuidString
                             }
                         }, onStageAction: handle, onEdit: openEditor, onAddStage: { raw in
                             guard let id = UUID(uuidString: raw) else { return }
                             stageTitle = ""
                             stageTask = id
                             addingStage = true
                         })
                .disabled(!loaded || loadFailed)
        }
        .onChange(of: mode, initial: true) { load() }
        .onChange(of: showClosed) {
            if !showClosed && (lane == .done || lane == .cancelled) { lane = .inbox; selectedTask = nil }
        }
        .sheet(isPresented: $settings) {
            NavigationStack {
                Form {
                    Section("Канбан") { Toggle("Показывать закрытые стадии", isOn: $showClosed) }
                    Section("Голосовой ввод") {
                        LabeledContent("Движок", value: "Apple Speech · локально")
                        LabeledContent("GigaAM v4", value: "Не подключён")
                        Text("При недоступности локального распознавания запись не отправляется в облако.")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
                .navigationTitle("Настройки")
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Готово") { settings = false } } }
            }
        }
        .sheet(isPresented: $addingStage) {
            NavigationStack {
                Form { HStack { TextField("Название", text: $stageTitle); DictationButton(value: $stageTitle) } }
                    .navigationTitle("Новый этап")
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button("Отмена") { addingStage = false } }
                        ToolbarItem(placement: .confirmationAction) {
                            Button("Добавить") {
                                let title = stageTitle.trimmingCharacters(in: .whitespacesAndNewlines)
                                guard let id = stageTask, !title.isEmpty else { return }
                                if update({ $0.addStage(title, to: id) }) != nil { lane = .ready; addingStage = false }
                            }.disabled(stageTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        }
                    }
            }
        }
        .sheet(item: $editTarget) { target in
            BoardEditor(heading: target.stage == nil ? "Редактирование задачи" : "Редактирование этапа",
                        title: target.stage?.title ?? target.task.title,
                        details: (target.stage == nil ? target.task.details : target.stage?.description) ?? "") { title, details in
                update { next in
                    if let stage = target.stage {
                        return next.editStage(stage.id, in: target.task.id, title: title, description: details)
                    }
                    return next.editTask(target.task.id, title: title, details: details)
                } == true
            }
        }
        .alert("Локальное хранилище", isPresented: Binding(get: { storageError != nil }, set: { if !$0 { storageError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(storageError ?? "") }
    }

    private func openEditor(taskID: String, stageID: String?) {
        guard let id = UUID(uuidString: taskID), let task = board.tasks.first(where: { $0.id == id }) else { return }
        let stage = stageID.flatMap(UUID.init(uuidString:)).flatMap { id in task.stages.first { $0.id == id } }
        guard stageID == nil || stage != nil else { return }
        editTarget = EditTarget(task: task, stage: stage)
    }

    private func load() {
        loaded = false
        loadFailed = false
        storageError = nil
        selectedTask = nil
        lane = .inbox
        board = Board()
        defer { loaded = true }
        do {
            do { board = try Board.load(from: file) }
            catch let error as CocoaError where error.code == .fileReadNoSuchFile {
                if mode == .demo, let seed = Bundle.main.url(forResource: "DemoBoard", withExtension: "json") {
                    board = try Board.load(from: seed)
                }
            }
        } catch {
            loadFailed = true
            storageError = "Не удалось прочитать задачи. Исходный файл не изменён."
        }
    }

    private func update<T>(_ change: (inout Board) -> T) -> T? {
        guard loaded, !loadFailed else { return nil }
        var next = board
        let result = change(&next)
        do {
            try next.save(to: file)
            board = next
            return result
        } catch {
            storageError = "Не удалось сохранить изменения. Повторите действие."
            return nil
        }
    }

    private var columns: [CompactBoard.Lane] {
        Board.Lane.allCases.filter { showClosed || ($0 != .done && $0 != .cancelled) }.map { lane in
            CompactBoard.Lane(id: lane.rawValue, title: lane.title, tasks: board.tasks.filter { $0.lanes.contains(lane) }.map { task in
                CompactBoard.TaskCard(id: task.id.uuidString, title: task.title, details: task.details, stages: task.stages.map { stage in
                    CompactBoard.Stage(id: stage.id.uuidString, title: stage.title, status: stage.lane.title, description: stage.description, actions: stage.lane.actions)
                })
            })
        }
    }

    private func handle(_ request: CompactBoard.StageActionRequest) {
        guard let task = UUID(uuidString: request.taskID), let stage = UUID(uuidString: request.stageID) else { return }
        let destination: Board.Lane = switch request.action {
        case .start, .resume: .active
        case .pause: .waiting
        case .finish: .done
        case .reopen: .ready
        }
        if update({ $0.transition(stage, in: task, to: destination, at: Date()) }) != nil,
           let updated = board.tasks.first(where: { $0.id == task }), !updated.lanes.contains(lane) {
            lane = updated.lanes.first ?? destination
        }
    }
}

private extension Board.Lane {
    var title: String {
        switch self {
        case .inbox: "Входящие"
        case .ready: "К работе"
        case .active: "В работе"
        case .waiting: "Ожидание"
        case .done: "Готово"
        case .cancelled: "Отменено"
        }
    }

    var actions: [CompactBoard.StageAction] {
        switch self {
        case .inbox, .ready: [.start]
        case .active: [.pause, .finish]
        case .waiting: [.resume, .finish]
        case .done, .cancelled: [.reopen]
        }
    }
}
