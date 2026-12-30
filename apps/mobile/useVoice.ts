import { useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { toByteArray } from 'base64-js'
import { seconds, VoiceBuffer } from './pcm'
import NativeNota from './specs/NativeNota'

type Phase = 'idle' | 'permission' | 'starting' | 'recording' | 'finishing'

const isBackground = () => AppState.currentState === 'background'

export function useVoice(attach: (value: { wav: string; duration: number }) => void) {
  const current = useRef<{ phase: Phase } | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [remaining, setRemaining] = useState(seconds)
  const [error, setError] = useState('')

  function reset() {
    current.current = null
    setPhase('idle')
  }

  async function finish(keep: boolean) {
    const capture = current.current
    if (!capture) return
    if (!keep || capture.phase === 'permission' || capture.phase === 'starting') {
      NativeNota.cancelCapture()
      reset()
      return
    }
    if (capture.phase !== 'recording') return
    capture.phase = 'finishing'
    setPhase('finishing')
    try {
      const { pcm, sampleRate } = await NativeNota.stopCapture()
      if (current.current !== capture) return
      const audio = new VoiceBuffer()
      const data = toByteArray(pcm)
      audio.append({ data: data.buffer as ArrayBuffer, sampleRate, channels: 1 })
      attach(audio.finish())
    } catch (e) {
      if (current.current === capture)
        setError(e instanceof Error ? e.message : '未能读取录音，请重试。')
    } finally {
      if (current.current === capture) reset()
    }
  }

  async function start() {
    if (current.current || AppState.currentState !== 'active') return
    const capture: { phase: Phase } = { phase: 'permission' }
    current.current = capture
    setError('')
    setRemaining(seconds)
    setPhase('permission')
    try {
      const granted = await NativeNota.requestMicrophone()
      if (current.current !== capture) return
      if (!granted) {
        setError('未获得麦克风权限。可直接打字，或在系统设置中允许录音。')
        reset()
        return
      }
      if (isBackground()) return reset()
      capture.phase = 'starting'
      setPhase('starting')
      await NativeNota.startCapture()
      if (current.current !== capture) return
      capture.phase = 'recording'
      setPhase('recording')
    } catch {
      if (current.current !== capture) return
      NativeNota.cancelCapture()
      setError('无法启动麦克风，请检查权限和设备后重试。')
      reset()
    }
  }

  useEffect(() => {
    if (phase !== 'recording') return
    const tick = setInterval(() => setRemaining((n) => Math.max(0, n - 1)), 1000)
    const end = setTimeout(() => void finish(true), seconds * 1000)
    return () => {
      clearInterval(tick)
      clearTimeout(end)
    }
  }, [phase])

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      const capture = current.current
      if (!capture || state === 'active' || (state === 'inactive' && capture.phase === 'permission'))
        return
      void finish(false)
      setError('录音已中断，未保存本段。')
    })
    return () => {
      sub.remove()
      if (current.current) NativeNota.cancelCapture()
      current.current = null
    }
  }, [])

  return { start, finish, remaining, error, phase, active: phase !== 'idle' }
}
