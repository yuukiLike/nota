// One short clip per process. The parent validates the WAV header before piping the bytes.
const { readFileSync } = require('node:fs')
const { OfflineRecognizer } = require('sherpa-onnx-node')

const audio = readFileSync(0)
const samples = new Float32Array((audio.length - 44) / 2)
for (let i = 0; i < samples.length; i++) samples[i] = audio.readInt16LE(44 + i * 2) / 32768

const recognizer = new OfflineRecognizer({
  featConfig: { sampleRate: 16000, featureDim: 80 },
  modelConfig: {
    paraformer: { model: process.argv[2] },
    tokens: process.argv[3],
    numThreads: 1,
    provider: 'cpu',
    debug: false,
  },
})
const stream = recognizer.createStream()
stream.acceptWaveform({ samples, sampleRate: 16000 })
recognizer.decode(stream)
process.stdout.write(JSON.stringify(recognizer.getResult(stream).text))
