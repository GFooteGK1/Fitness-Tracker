import SwiftUI
import UIKit

@main
@MainActor
struct SociusWeightPilotApp: App {
    @UIApplicationDelegateAdaptor(WeightPilotAppDelegate.self) private var appDelegate
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var controller = WeightPilotController.shared

    var body: some Scene {
        WindowGroup {
            WeightSetupView(controller: controller)
                .onReceive(NotificationCenter.default.publisher(for: UIApplication.protectedDataDidBecomeAvailableNotification)) { _ in
                    controller.appBecameAvailable()
                }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { controller.appBecameAvailable() }
        }
    }
}

@MainActor
final class WeightPilotAppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        WeightPilotController.shared.restoreAtLaunch()
        return true
    }
}

@MainActor
private struct WeightSetupView: View {
    @ObservedObject var controller: WeightPilotController
    @State private var code = ""

    var body: some View {
        NavigationStack {
            Form {
                Section("Connection") {
                    Text(controller.message)
                    if !controller.available {
                        Text("Weight inspection requires HealthKit on an iPhone.").foregroundStyle(.secondary)
                    } else if let destination = controller.destination {
                        LabeledContent("Socius destination", value: destination)
                    } else {
                        Text("This build can inspect sources. An approved Socius destination is required for pairing and import.")
                            .foregroundStyle(.secondary)
                    }
                }

                if controller.isPaired {
                    importControls
                } else if controller.available {
                    setupControls
                }

                if let settingsURL = controller.settingsURL {
                    Section {
                        Link("Manage connection in Socius", destination: settingsURL)
                    }
                }
            }
            .navigationTitle("Apple Health Weight")
        }
    }

    private var setupControls: some View {
        Group {
            Section {
                Button("Inspect recent Weight sources") {
                    Task { await controller.inspectSources() }
                }
                .disabled(controller.inspecting || controller.changingConnection)

                ForEach(controller.sources) { source in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(source.name).font(.headline)
                        Text(source.bundleId).font(.footnote.monospaced()).foregroundStyle(.secondary)
                            .textSelection(.enabled)
                    }
                    .accessibilityElement(children: .combine)
                }
            } header: {
                Text("Weight sources")
            } footer: {
                Text("Shows writer names and bundle IDs from the last 24 hours. Weight values are hidden, and this check stays on the iPhone.")
            }

            if controller.hasDestination && !controller.sources.isEmpty {
                Section {
                    SecureField("Socius pairing code", text: $code)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Button("Pair iPhone") {
                        controller.pair(code: code)
                        code = ""
                    }
                    .disabled(code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || controller.changingConnection || controller.inspecting)
                } header: {
                    Text("Pair with Socius")
                } footer: {
                    Text("Paste a code from your signed-in Socius account for the matching Weight source.")
                }
            }
        }
    }

    private var importControls: some View {
        Group {
            Section("Weight import") {
                if let source = controller.pairedSource {
                    LabeledContent("Paired source", value: source)
                }
                Button("Sync Weight") { controller.syncNow() }
                    .disabled(controller.syncing || controller.changingConnection)
                if controller.syncing { ProgressView("Checking for new Weight samples") }

                if controller.automatic {
                    Label("Automatic delivery enabled", systemImage: "checkmark.circle")
                } else if controller.foregroundVerified {
                    Button("Enable automatic delivery") {
                        Task { await controller.enableAutomatic() }
                    }
                    .disabled(controller.syncing || controller.changingConnection)
                } else {
                    Text("Confirm a foreground import before enabling automatic delivery.").foregroundStyle(.secondary)
                }
            }
            Section {
                Button("Disconnect", role: .destructive) {
                    Task { await controller.disconnect() }
                }
                .disabled(controller.changingConnection)
            } footer: {
                Text("Disconnect stops local imports. If this iPhone is offline, use Socius to revoke the connection there.")
            }
        }
    }
}
