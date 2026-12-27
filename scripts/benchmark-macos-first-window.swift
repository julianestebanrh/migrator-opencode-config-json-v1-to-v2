import Foundation
import CoreGraphics

let args = CommandLine.arguments
guard args.count >= 3, let count = Int(args[2]), count > 0 else {
    fputs("Usage: swift scripts/benchmark-macos-first-window.swift <app-executable> <samples> [--electron]\n", stderr)
    exit(2)
}
let binary = URL(fileURLWithPath: args[1])
let electron = args.contains("--electron")
var samples: [Double] = []
for attempt in 0...count {
    let profile = FileManager.default.temporaryDirectory.appendingPathComponent("migrator-probe-" + UUID().uuidString)
    try FileManager.default.createDirectory(at: profile, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: profile) }
    let process = Process()
    process.executableURL = binary
    process.currentDirectoryURL = profile
    process.arguments = electron ? ["--user-data-dir=" + profile.path, "--no-first-run"] : []
    process.environment = ProcessInfo.processInfo.environment.merging([
        "HOME": profile.path, "CFFIXED_USER_HOME": profile.path, "XDG_CONFIG_HOME": profile.path
    ]) { _, override in override }
    process.standardOutput = FileHandle.nullDevice
    process.standardError = FileHandle.nullDevice
    let start = DispatchTime.now().uptimeNanoseconds
    try process.run()
    var elapsed: Double?
    while process.isRunning && DispatchTime.now().uptimeNanoseconds - start < 8_000_000_000 {
        let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        if windows.contains(where: { w in
            guard (w[kCGWindowOwnerPID as String] as? Int32) == process.processIdentifier,
                (w[kCGWindowLayer as String] as? Int) == 0,
                let bounds = w[kCGWindowBounds as String] as? [String: CGFloat] else { return false }
            return bounds["Width", default: 0] >= 320 && bounds["Height", default: 0] >= 240
        }) {
            elapsed = Double(DispatchTime.now().uptimeNanoseconds - start) / 1_000_000
            break
        }
        Thread.sleep(forTimeInterval: 0.01)
    }
    if process.isRunning {
        process.terminate()
        let deadline = DispatchTime.now().uptimeNanoseconds + 2_000_000_000
        while process.isRunning && DispatchTime.now().uptimeNanoseconds < deadline {
            Thread.sleep(forTimeInterval: 0.01)
        }
        if process.isRunning { kill(process.processIdentifier, SIGKILL) }
    }
    process.waitUntilExit()
    guard let elapsed else { fputs("No visible window observed on sample \(attempt + 1).\n", stderr); exit(1) }
    if attempt > 0 { samples.append(elapsed) }
    Thread.sleep(forTimeInterval: 0.25)
}
let ordered = samples.sorted()
let result: [String: Any] = ["count":count, "warmup":1, "pollMs":10, "medianMs":ordered[ordered.count / 2], "minMs":ordered.first!, "maxMs":ordered.last!]
let data = try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])
print(String(decoding: data, as: UTF8.self))
