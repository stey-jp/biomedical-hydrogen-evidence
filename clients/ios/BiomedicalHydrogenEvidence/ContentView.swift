import SwiftUI

@MainActor
final class SearchViewModel: ObservableObject {
    @Published private(set) var status = "検索語を入力してください。"
    @Published private(set) var attribution: String?
    @Published var query = ""
    @Published private(set) var studies: [StudySummary] = []
    @Published private(set) var isLoading = false
    @Published var errorMessage: String?

    func search() async {
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }
        do {
            let result = try await APIClient.shared.search(query: query.trimmingCharacters(in: .whitespacesAndNewlines))
            studies = result.data
            attribution = result.meta.attribution.map { "米国国立医学図書館（NLM）MeSH " + $0.version + " の英語版を加工。独自訳を含みます。" }
            if result.meta.corpusState == "empty" {
                status = "公開対象の論文はまだありません。"
            } else if result.meta.coverage != "complete" {
                status = "情報が不足しているため、確認できた範囲のみ表示します。"
            } else {
                status = studies.isEmpty ? "該当する研究はありません。" : ""
            }
        } catch {
            studies = []
            errorMessage = error.localizedDescription
        }
    }
}

struct ContentView: View {
    @StateObject private var model = SearchViewModel()

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text("研究報告が存在することと、医学的効果が確立していることは異なります。診断・治療の助言ではありません。")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .accessibilityLabel("医学的効果と医療助言に関する注意")
                }

                if let attribution = model.attribution {
                    Text(attribution).font(.footnote).foregroundStyle(.secondary)
                }

                Section("検索") {
                    TextField("例: 水素吸入", text: $model.query)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .submitLabel(.search)
                        .onSubmit { Task { await model.search() } }
                    Button("検索") { Task { await model.search() } }
                        .disabled(model.isLoading)
                }

                if model.isLoading {
                    ProgressView("読み込み中")
                } else if let message = model.errorMessage {
                    Text(message).foregroundStyle(.red)
                } else if model.studies.isEmpty {
                    Text(model.status)
                        .foregroundStyle(.secondary)
                } else {
                    if !model.status.isEmpty { Text(model.status) }
                    Section("研究") {
                        ForEach(model.studies) { study in
                            NavigationLink(value: study.publicId) {
                                StudyRow(study: study)
                            }
                        }
                    }
                }
            }
            .navigationTitle("Hydrogen Evidence")
            .navigationDestination(for: String.self) { publicId in
                StudyDetailView(publicId: publicId)
            }
        }
    }
}

private struct StudyRow: View {
    let study: StudySummary

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(study.title).font(.headline)
            Text("\(study.publicationYear) · \(study.speciesType) · \(study.studyDesign)")
                .font(.caption)
                .foregroundStyle(.secondary)
            Text("Verification: \(study.verificationStatus)")
                .font(.caption)
        }
        .padding(.vertical, 4)
    }
}
