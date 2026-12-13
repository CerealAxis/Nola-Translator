import AppKit
import CoreMedia
import ScreenCaptureKit

private struct Application: Encodable {
  let pid: pid_t
  let name: String
  let started: Int64
}

private final class AudioSink: NSObject, SCStreamOutput, SCStreamDelegate {
  func stream(_ stream: SCStream, didStopWithError error: Error) {
    exit(EXIT_FAILURE)
  }

  func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer,
              of type: SCStreamOutputType) {
    guard type == .audio, sample.isValid, sample.numSamples > 0 else { return }
    guard let description = sample.formatDescription,
          let format = CMAudioFormatDescriptionGetStreamBasicDescription(description)?.pointee,
          format.mFormatID == kAudioFormatLinearPCM,
          format.mFormatFlags & kAudioFormatFlagIsFloat != 0,
          format.mBitsPerChannel == 32, format.mChannelsPerFrame == 1,
          format.mSampleRate == 48000 else { exit(EXIT_FAILURE) }
    var list = AudioBufferList()
    var retained: CMBlockBuffer?
    let result = CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
      sample, bufferListSizeNeededOut: nil, bufferListOut: &list,
      bufferListSize: MemoryLayout<AudioBufferList>.size,
      blockBufferAllocator: nil, blockBufferMemoryAllocator: nil,
      flags: 0, blockBufferOut: &retained)
    guard result == noErr, let bytes = list.mBuffers.mData else { exit(EXIT_FAILURE) }
    withExtendedLifetime(retained) {
      FileHandle.standardOutput.write(Data(bytes: bytes, count: Int(list.mBuffers.mDataByteSize)))
    }
  }
}

@main
struct MacCapture {
  @MainActor
  static func main() async throws {
    let arguments = CommandLine.arguments
    if arguments.count == 2, arguments[1] == "--list" {
      let applications = NSWorkspace.shared.runningApplications.compactMap { app -> Application? in
        guard app.activationPolicy == .regular, !app.isTerminated,
              let name = app.localizedName, let date = app.launchDate else { return nil }
        return Application(pid: app.processIdentifier, name: name,
                           started: Int64(date.timeIntervalSince1970 * 1000))
      }
      FileHandle.standardOutput.write(try JSONEncoder().encode(applications))
      return
    }
    guard arguments.count == 3, let desktopPID = pid_t(arguments[2]) else { exit(EXIT_FAILURE) }
    let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: false)
    guard let display = content.displays.first else { exit(EXIT_FAILURE) }
    let filter: SCContentFilter
    var target: NSRunningApplication?
    if arguments[1] == "system" {
      let excluded = content.applications.filter { $0.processID == desktopPID }
      filter = SCContentFilter(display: display, excludingApplications: excluded, exceptingWindows: [])
    } else {
      let parts = arguments[1].split(separator: ":")
      guard parts.count == 2, parts[0] == "application", let pid = pid_t(parts[1]),
            pid != desktopPID, let app = content.applications.first(where: { $0.processID == pid }),
            let running = NSRunningApplication(processIdentifier: pid) else { exit(EXIT_FAILURE) }
      target = running
      filter = SCContentFilter(display: display, including: [app], exceptingWindows: [])
    }
    let config = SCStreamConfiguration()
    config.capturesAudio = true
    config.excludesCurrentProcessAudio = true
    config.channelCount = 1
    config.sampleRate = 48000
    config.width = 2
    config.height = 2
    config.minimumFrameInterval = CMTime(value: 1, timescale: 1)
    let sink = AudioSink()
    let stream = SCStream(filter: filter, configuration: config, delegate: sink)
    try stream.addStreamOutput(sink, type: .audio, sampleHandlerQueue: DispatchQueue(label: "nola.audio"))
    try await stream.startCapture()
    while getppid() != 1 && target?.isTerminated != true {
      try await Task.sleep(nanoseconds: 500_000_000)
    }
    try await stream.stopCapture()
    withExtendedLifetime(sink) {}
  }
}
