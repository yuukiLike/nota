// Keep native inference off the HTTP event loop. Samples never touch a temporary file.
const { SpeakerEmbeddingExtractor } = require('sherpa-onnx-node')
const { readFileSync } = require('node:fs')
const extractor = new SpeakerEmbeddingExtractor({
  model: process.argv[2],
  numThreads: 1,
  provider: 'cpu',
  debug: false,
})
const audio = readFileSync(0)
const stream = extractor.createStream()
const samples = new Float32Array((audio.length - 44) / 2)
for (let i = 0; i < samples.length; ++i) samples[i] = audio.readInt16LE(44 + 2 * i) / 32768
stream.acceptWaveform({ samples, sampleRate: 16000 })
stream.inputFinished()
if (!extractor.isReady(stream)) throw Error('insufficient speech')
const vector = extractor.compute(stream, false)
process.stdout.write(JSON.stringify(Array.from(vector)))
