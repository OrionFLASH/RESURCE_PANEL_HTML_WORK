import SwiftUI

enum BoardLayout {
    static func visibleLanes(_ lanes: [String], selected: String?, wide: Bool) -> [String] {
        guard !lanes.isEmpty else { return [] }
        let index = lanes.firstIndex { $0 == selected } ?? 0
        guard wide, lanes.count > 1 else { return [lanes[index]] }
        let start = min(index, lanes.count - 2)
        return Array(lanes[start...start + 1])
    }
}

struct CompactBoard: View {
    struct Lane: Identifiable {
        let id: String
        let title: String
        let tasks: [TaskCard]
    }

    struct TaskCard: Identifiable {
        let id: String
        let title: String
        var summary: String? = nil
        var details: String? = nil
        var stages: [Stage] = []
    }

    struct Stage: Identifiable {
        let id: String
        let title: String
        var status: String? = nil
        var description: String? = nil
        var actions: [StageAction] = []
    }

    enum StageAction: Hashable {
        case start, pause, resume, finish, reopen

        fileprivate var title: LocalizedStringKey {
            switch self {
            case .start: "Начать"
            case .pause: "Приостановить"
            case .resume: "Продолжить"
            case .finish: "Завершить"
            case .reopen: "Открыть снова"
            }
        }
    }

    struct QuickCreateRequest {
        let laneID: Lane.ID
        let title: String
    }

    struct StageActionRequest {
        let taskID: TaskCard.ID
        let stageID: Stage.ID
        let action: StageAction
    }

    // Pass stable domain IDs and feed updated DTOs back after handling a callback.
    let lanes: [Lane]
    let selectedLaneID: Lane.ID?
    let selectedTaskID: TaskCard.ID?
    let onSelectLane: (Lane.ID) -> Void
    let onSelectTask: (TaskCard.ID?) -> Void
    let onQuickCreate: (QuickCreateRequest) -> Void
    let onStageAction: (StageActionRequest) -> Void
    let onEdit: (String, String?) -> Void
    let onAddStage: (String) -> Void

    @Environment(\.colorScheme) private var colorScheme
    @State private var creationLane: Lane?
    @State private var draftTitle = ""

    init(
        lanes: [Lane],
        selectedLaneID: Lane.ID? = nil,
        selectedTaskID: TaskCard.ID? = nil,
        onSelectLane: @escaping (Lane.ID) -> Void,
        onSelectTask: @escaping (TaskCard.ID?) -> Void,
        onQuickCreate: @escaping (QuickCreateRequest) -> Void,
        onStageAction: @escaping (StageActionRequest) -> Void,
        onEdit: @escaping (String, String?) -> Void,
        onAddStage: @escaping (String) -> Void
    ) {
        self.lanes = lanes
        self.selectedLaneID = selectedLaneID
        self.selectedTaskID = selectedTaskID
        self.onSelectLane = onSelectLane
        self.onSelectTask = onSelectTask
        self.onQuickCreate = onQuickCreate
        self.onStageAction = onStageAction
        self.onEdit = onEdit
        self.onAddStage = onAddStage
    }

    private var activeLane: Lane? {
        lanes.first { $0.id == selectedLaneID } ?? lanes.first
    }

    private var opalBlue: Color {
        colorScheme == .dark
            ? Color(red: 0.63, green: 0.79, blue: 1)
            : Color(red: 0.14, green: 0.35, blue: 0.64)
    }

    private var boardBackground: Color {
        colorScheme == .dark
            ? Color(red: 0.10, green: 0.14, blue: 0.20)
            : Color(red: 0.93, green: 0.96, blue: 0.99)
    }

    private var panelBackground: Color {
        colorScheme == .dark ? Color(red: 0.20, green: 0.25, blue: 0.29) : Color(red: 0.96, green: 0.98, blue: 0.99)
    }

    var body: some View {
        GeometryReader { geometry in
            let lane = activeLane
            let task = lane?.tasks.first { $0.id == selectedTaskID }
            let isWide = geometry.size.width >= 700

            HStack(alignment: .top, spacing: 8) {
                if isWide || task == nil {
                    boardList(lane, wide: isWide)
                }
                if let task {
                    inspector(task, isWide: isWide)
                        .frame(maxWidth: isWide ? min(geometry.size.width * 0.44, 520) : .infinity)
                        .id(task.id)
                }
            }
            .padding(8)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
        .background {
            if colorScheme == .dark { boardBackground }
            else {
                LinearGradient(colors: [Color(red: 0.77, green: 0.88, blue: 0.94), Color(red: 0.88, green: 0.86, blue: 0.95), Color(red: 0.82, green: 0.92, blue: 0.92)], startPoint: .topLeading, endPoint: .bottomTrailing)
            }
        }
        .tint(opalBlue)
        .sheet(item: $creationLane) { lane in
            quickCreateForm(lane)
                .tint(opalBlue)
        }
    }

    private func boardList(_ lane: Lane?, wide: Bool) -> some View {
        let visible = BoardLayout.visibleLanes(lanes.map(\.id), selected: lane?.id, wide: wide)
        return VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("Канбан").font(.title3.weight(.semibold)).accessibilityAddTraits(.isHeader)
                Spacer()
                if let inbox = lanes.first {
                    Button { draftTitle = ""; creationLane = inbox } label: {
                        Image(systemName: "plus").frame(width: 44, height: 44)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityLabel("Новая задача")
                }
            }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 3), spacing: 4) {
                ForEach(lanes) { option in
                    let selected = option.id == lane?.id
                    Button { onSelectLane(option.id) } label: {
                        VStack(spacing: 1) {
                            Text(option.title).font(.caption.weight(.semibold))
                            Text(option.tasks.count.formatted()).font(.caption2.monospacedDigit())
                        }
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(selected ? opalBlue.opacity(0.20) : panelBackground.opacity(0.78), in: RoundedRectangle(cornerRadius: 7))
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("lane-\(option.id)")
                    .accessibilityAddTraits(selected ? .isSelected : [])
                }
            }
            HStack(alignment: .top, spacing: 6) {
                ForEach(visible, id: \.self) { id in
                    if let column = lanes.first(where: { $0.id == id }) { laneColumn(column) }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func laneColumn(_ lane: Lane) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(lane.title).font(.subheadline.weight(.semibold)).accessibilityAddTraits(.isHeader)
            ScrollView(.vertical) {
                LazyVStack(alignment: .leading, spacing: 4) {
                    if lane.tasks.isEmpty { Text("Задач нет").font(.caption).foregroundStyle(.secondary) }
                    ForEach(lane.tasks) { task in taskRow(task, laneID: lane.id) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .accessibilityIdentifier("column-\(lane.id)")
        }
        .padding(6)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(panelBackground.opacity(0.66), in: RoundedRectangle(cornerRadius: 9))
    }

    private func taskRow(_ task: TaskCard, laneID: String) -> some View {
        let isSelected = task.id == selectedTaskID

        return Button {
            if laneID != activeLane?.id { onSelectLane(laneID) }
            onSelectTask(task.id)
        } label: {
            HStack(alignment: .top, spacing: 8) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(task.title)
                        .font(.subheadline.weight(.semibold))
                    if let summary = task.summary, !summary.isEmpty {
                        Text(summary)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .fixedSize(horizontal: false, vertical: true)

                if isSelected {
                    Image(systemName: "checkmark.circle.fill")
                        .foregroundStyle(opalBlue)
                        .accessibilityHidden(true)
                }
            }
            .multilineTextAlignment(.leading)
            .padding(.horizontal, 7)
            .padding(.vertical, 4)
            .frame(minWidth: 44, minHeight: 44)
            .background(isSelected ? opalBlue.opacity(0.15) : panelBackground, in: RoundedRectangle(cornerRadius: 7))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }

    private func inspector(_ task: TaskCard, isWide: Bool) -> some View {
        ScrollView(.vertical) {
            LazyVStack(alignment: .leading, spacing: 7) {
                Button {
                    onSelectTask(nil)
                } label: {
                    if isWide {
                        controlLabel("Закрыть детали", icon: "xmark")
                    } else {
                        controlLabel("К списку задач", icon: "chevron.backward")
                    }
                }
                .buttonStyle(.plain)

                Text(task.title)
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)

                if let summary = task.summary, !summary.isEmpty {
                    Text(summary)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }

                if let details = task.details, !details.isEmpty {
                    Text(details)
                }

                HStack {
                    Button("Редактировать", systemImage: "pencil") { onEdit(task.id, nil) }
                    Button("Этап", systemImage: "plus") { onAddStage(task.id) }
                }
                .font(.subheadline)
                .buttonStyle(.bordered)

                Text("Этапы").font(.headline).accessibilityAddTraits(.isHeader)
                if task.stages.isEmpty { Text("У задачи пока нет этапов.").font(.caption).foregroundStyle(.secondary) }

                ForEach(task.stages) { stage in
                    stageSection(stage, taskID: task.id)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(8)
        }
        .background(panelBackground, in: RoundedRectangle(cornerRadius: 9))
    }

    private func stageSection(_ stage: Stage, taskID: TaskCard.ID) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(stage.title).font(.subheadline.weight(.semibold)).accessibilityAddTraits(.isHeader)
                Spacer()
                Button { onEdit(taskID, stage.id) } label: { Image(systemName: "pencil").frame(width: 44, height: 44) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Править этап: \(stage.title)")
            }

            if let status = stage.status, !status.isEmpty {
                Text(status)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            if let description = stage.description, !description.isEmpty { Text(description).font(.caption) }

            ForEach(stage.actions, id: \.self) { action in
                Button {
                    onStageAction(.init(taskID: taskID, stageID: stage.id, action: action))
                } label: {
                    controlLabel(action.title)
                }
                .buttonStyle(.plain)
                .accessibilityHint(Text(stage.title))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(6)
        .background(boardBackground, in: RoundedRectangle(cornerRadius: 7))
    }

    private func quickCreateForm(_ lane: Lane) -> some View {
        let title = draftTitle.trimmingCharacters(in: .whitespacesAndNewlines)

        return ScrollView(.vertical) {
            VStack(alignment: .leading, spacing: 12) {
                Text("Новая задача")
                    .font(.title2.weight(.semibold))
                    .accessibilityAddTraits(.isHeader)

                Text(lane.title)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)

                TextField(
                    "Название задачи",
                    text: $draftTitle,
                    prompt: Text("Название задачи"),
                    axis: .vertical
                )
                .padding(.horizontal, 12)
                .frame(minWidth: 44, minHeight: 44)
                .background(panelBackground, in: RoundedRectangle(cornerRadius: 12))

                DictationButton(value: $draftTitle)

                Button {
                    onQuickCreate(.init(laneID: lane.id, title: title))
                    creationLane = nil
                } label: {
                    controlLabel("Создать задачу", icon: "plus")
                }
                .buttonStyle(.plain)
                .disabled(title.isEmpty)
                .opacity(title.isEmpty ? 0.5 : 1)

                Button {
                    creationLane = nil
                } label: {
                    controlLabel("Отмена")
                }
                .buttonStyle(.plain)
            }
            .padding(20)
            .padding(.top, 8)
        }
        .background(boardBackground)
        .presentationDragIndicator(.visible)
    }

    private func controlLabel(_ title: LocalizedStringKey, icon: String? = nil) -> some View {
        controlLabel(Text(title), icon: icon)
    }

    private func controlLabel(_ title: Text, icon: String?) -> some View {
        HStack(spacing: 8) {
            if let icon {
                Image(systemName: icon)
                    .accessibilityHidden(true)
            }
            title
                .fixedSize(horizontal: false, vertical: true)
        }
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(opalBlue)
        .multilineTextAlignment(.leading)
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .frame(minWidth: 44, maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .background(opalBlue.opacity(0.10), in: RoundedRectangle(cornerRadius: 10))
        .contentShape(Rectangle())
    }
}