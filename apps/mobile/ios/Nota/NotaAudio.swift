import AVFoundation
import React

// The input node can run at 44.1 or 48 kHz. VoiceBuffer resamples to 16 kHz.
private final class Samples {
  let rate: Double
  private let lock = NSLock()
  private var values: [Int16]
  private var count = 0

  init(rate: Double) {
    self.rate = rate
    values = Array(repeating: 0, count: Int(rate) * 9)
  }

  func append(_ buffer: AVAudioPCMBuffer) {
    guard let channels = buffer.floatChannelData else { return }
    lock.lock()
    defer { lock.unlock() }
    let frames = min(Int(buffer.frameLength), values.count - count)
    for index in 0..<frames {
      var sample = channels[0][index]
      if buffer.format.channelCount > 1 { sample = (sample + channels[1][index]) / 2 }
      values[count + index] = Int16(max(-32768, min(32767, sample * 32768))).littleEndian
    }
    count += frames
  }

  func encoded() -> String {
    lock.lock()
    defer { lock.unlock() }
    return values.withUnsafeBytes { Data($0.prefix(count * 2)).base64EncodedString() }
  }
}

// All session, engine and player changes run on the main queue.
@objcMembers final class NotaAudio: NSObject, AVAudioPlayerDelegate {
  private let session = AVAudioSession.sharedInstance()
  private var engine: AVAudioEngine?
  private var samples: Samples?
  private var player: AVAudioPlayer?
  private var completion: RCTPromiseResolveBlock?
  private var failure: RCTPromiseRejectBlock?

  func requestMicrophone(_ resolve: @escaping RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
    if #available(iOS 17, *) {
      AVAudioApplication.requestRecordPermission { resolve($0) }
    } else {
      session.requestRecordPermission { resolve($0) }
    }
  }

  func startCapture(_ resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
    cancelCapture()
    stopPlayback()
    do {
      try session.setCategory(.record, mode: .default)
      try session.setActive(true)
      let engine = AVAudioEngine()
      let input = engine.inputNode
      let format = input.outputFormat(forBus: 0)
      guard format.channelCount > 0, (8000...192000).contains(format.sampleRate),
            format.commonFormat == .pcmFormatFloat32, !format.isInterleaved else {
        deactivate()
        return reject("format", "麦克风不可用。", nil)
      }
      let samples = Samples(rate: format.sampleRate)
      input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in samples.append(buffer) }
      self.samples = samples
      self.engine = engine
      try engine.start()
      DispatchQueue.main.asyncAfter(deadline: .now() + 9) { [weak self, weak engine] in
        if let engine, self?.engine === engine { self?.stopEngine() }
      }
      resolve(nil)
    } catch {
      cancelCapture()
      deactivate()
      reject("capture", "无法启动录音。", error)
    }
  }

  private func deactivate() {
    try? session.setActive(false, options: .notifyOthersOnDeactivation)
  }

  private func stopEngine() {
    guard let engine else { return }
    engine.stop()
    engine.inputNode.removeTap(onBus: 0)
    self.engine = nil
    deactivate()
  }

  func stopCapture(_ resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
    stopEngine()
    guard let samples else { return reject("capture", "录音已中断。", nil) }
    self.samples = nil
    resolve(["pcm": samples.encoded(), "sampleRate": samples.rate])
  }

  func cancelCapture() {
    stopEngine()
    samples = nil
  }

  func playAudio(_ wav: String, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    stopPlayback()
    guard samples == nil, let data = Data(base64Encoded: wav) else {
      return reject("audio", "无法回听录音。", nil)
    }
    do {
      let player = try AVAudioPlayer(data: data)
      try session.setCategory(.playback, mode: .default)
      try session.setActive(true)
      player.delegate = self
      self.player = player
      completion = resolve
      failure = reject
      if !player.play() { finishPlayback(false) }
    } catch {
      deactivate()
      reject("audio", "无法回听录音。", error)
    }
  }

  func stopPlayback() { finishPlayback(true) }

  private func finishPlayback(_ success: Bool) {
    guard let player else { return }
    player.delegate = nil
    player.stop()
    self.player = nil
    deactivate()
    if success { completion?(nil) } else { failure?("audio", "回听录音失败。", nil) }
    completion = nil
    failure = nil
  }

  func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    if self.player === player { finishPlayback(flag) }
  }

  func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
    if self.player === player { finishPlayback(false) }
  }
}
