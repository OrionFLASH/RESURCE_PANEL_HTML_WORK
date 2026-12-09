import AVFoundation
import Speech
import SwiftUI

@MainActor final class LocalDictation: ObservableObject {
    @Published private(set) var text = ""
    @Published private(set) var level: Double = 0
    @Published private(set) var recording = false
    @Published private(set) var finishing = false
    @Published private(set) var error: String?
    private let engine = AVAudioEngine()
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var tapped = false
    private var audioActive = false
    private var generation = UUID()

    func start() async {
        guard task == nil, let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "ru-RU")), recognizer.supportsOnDeviceRecognition else {
            error = "Локальное распознавание русского недоступно на этом устройстве. Аудио на сервер не отправляется."
            return
        }
        let id = UUID(); generation = id
        let speech = await withCheckedContinuation { continuation in
            SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0) }
        }
        guard generation == id else { return }
        guard speech == .authorized else { error = "Разрешите распознавание речи в настройках iOS."; return }
        let mic = await AVAudioApplication.requestRecordPermission()
        guard generation == id else { return }
        guard mic else { error = "Разрешите доступ к микрофону в настройках iOS."; return }
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = true
        request.addsPunctuation = true
        let audio = AVAudioSession.sharedInstance()
        do {
            try audio.setCategory(.record, mode: .measurement)
            try audio.setActive(true)
            audioActive = true
            let input = engine.inputNode
            let format = input.outputFormat(forBus: 0)
            guard format.sampleRate > 0, format.channelCount > 0 else {
                cancel(); error = "Нет доступного аудиовхода."; return
            }
            input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
                request.append(buffer)
                guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return }
                let count = Int(buffer.frameLength)
                let power = (0..<count).reduce(Float.zero) { $0 + samples[$1] * samples[$1] } / Float(count)
                let amplitude = min(1, Double(sqrt(power)) * 12)
                Task { @MainActor [weak self] in
                    guard let self, self.generation == id, self.recording else { return }
                    self.level = amplitude
                }
            }
            tapped = true
            self.request = request
            task = recognizer.recognitionTask(with: request) { [weak self] result, failure in
                let partial = result?.bestTranscription.formattedString
                let final = result?.isFinal == true
                Task { @MainActor [weak self] in
                    guard let self, self.generation == id else { return }
                    if let partial { self.text = partial }
                    if final || failure != nil {
                        self.cancel()
                        if failure != nil && self.text.isEmpty { self.error = "Речь не распознана. Проверьте микрофон или введите текст вручную." }
                    }
                }
            }
            engine.prepare()
            try engine.start()
            recording = true
        } catch { cancel(); self.error = "Не удалось начать запись с микрофона." }
    }

    func stop() {
        guard recording else { return }
        stopAudio()
        finishing = true
        request?.endAudio()
        let id = generation
        Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(2))
            if let self, self.generation == id, self.finishing { self.cancel() }
        }
    }

    private func stopAudio() {
        if engine.isRunning { engine.stop() }
        if tapped { engine.inputNode.removeTap(onBus: 0); tapped = false }
        if audioActive { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation); audioActive = false }
        recording = false
        level = 0
    }

    func cancel() {
        generation = UUID()
        stopAudio()
        task?.cancel()
        task = nil
        request = nil
        finishing = false
    }
}

struct DictationButton: View {
    @Binding var value: String
    @State private var showing = false

    var body: some View {
        Button { showing = true } label: {
            Image(systemName: "mic").frame(minWidth: 44, minHeight: 44)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Голосовой ввод")
        .sheet(isPresented: $showing) { DictationSheet { text in
            value = value.isEmpty ? text : value + " " + text
        } }
    }
}

private struct DictationSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @StateObject private var session = LocalDictation()
    let insert: (String) -> Void

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 16) {
                Label("Распознавание на устройстве · Apple Speech", systemImage: "lock.shield")
                    .font(.footnote).foregroundStyle(.secondary)
                HStack(spacing: 5) {
                    ForEach(0..<21) { i in
                        let envelope = 1 - Double(abs(10 - i)) / 12
                        Capsule().fill(Color.cyan.gradient)
                            .frame(width: 4, height: 5 + 58 * session.level * envelope * (i.isMultiple(of: 3) ? 0.65 : 1))
                    }
                }
                .frame(maxWidth: .infinity, minHeight: 72)
                .animation(reduceMotion ? nil : .easeOut(duration: 0.12), value: session.level)
                .accessibilityHidden(true)
                ScrollView {
                    Text(session.error ?? (session.text.isEmpty ? "Говорите — текст появится здесь." : session.text))
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .textSelection(.enabled)
                }
                if session.recording {
                    Button("Остановить", systemImage: "stop.fill") { session.stop() }
                        .buttonStyle(.bordered)
                } else if session.finishing { ProgressView("Завершаем распознавание…") }
            }
            .padding()
            .navigationTitle("Голосовой ввод")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Отмена") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Вставить") { insert(session.text); dismiss() }
                        .disabled(session.text.isEmpty || session.recording || session.finishing)
                }
            }
        }
        .task { await session.start() }
        .onDisappear { session.cancel() }
    }
}
