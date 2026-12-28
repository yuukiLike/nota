import { useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { requestRecordingPermissionsAsync, setAudioModeAsync, useAudioStream } from 'expo-audio'
import { seconds, VoiceBuffer } from './pcm'

type Capture = { phase: 'permission' | 'starting' | 'recording'; audio: VoiceBuffer; cancelled: boolean }

export function useVoice(attach: (value: { wav: string; duration: number }) => void) {
  const current = useRef<Capture | null>(null)
  const [phase, setPhase] = useState<Capture['phase'] | 'idle'>('idle')
  const [remaining, setRemaining] = useState(seconds)
  const [error, setError] = useState('')
  const { stream } = useAudioStream({
    sampleRate: 16000,
    channels: 1,
    encoding: 'int16',
    onBuffer(buffer) {
      const capture = current.current
      if (!capture || capture.phase !== 'recording' || capture.cancelled) return
      try {
        if (capture.audio.append(buffer)) finish(true)
      } catch {
        finish(false)
        setError('录音格式发生变化，请重试。')
      }
    },
  })

  function stopMic() {
    stream.stop()
    // AudioStream switches the iOS session to record-only. Re-enable playback.
    void setAudioModeAsync({ allowsRecording: false }).catch(() => {})
  }

  function finish(keep: boolean) {
    const capture = current.current
    if (!capture) return
    if (capture.phase !== 'recording') {
      capture.cancelled = true
      return
    }
    current.current = null
    setPhase('idle')
    stopMic()
    if (keep) {
      try {
        attach(capture.audio.finish())
      } catch {
        setError('没有录到完整的声音，请再试一次。')
      }
    }
  }

  async function start() {
    if (current.current || AppState.currentState !== 'active') return
    const capture: Capture = { phase: 'permission', audio: new VoiceBuffer(), cancelled: false }
    current.current = capture
    setPhase('permission')
    setError('')
    try {
      const permission = await requestRecordingPermissionsAsync()
      if (!permission.granted) {
        setError('未获得麦克风权限。可直接打字，或在系统设置中允许录音。')
        return
      }
      if (capture.cancelled || AppState.currentState !== 'active') {
        setError('录音未开始，回到便签后可重新录音。')
        return
      }
      capture.phase = 'starting'
      setPhase('starting')
      await stream.start()
      if (capture.cancelled || AppState.currentState !== 'active') {
        stopMic()
        return
      }
      capture.phase = 'recording'
      setRemaining(seconds)
      setPhase('recording')
    } catch {
      setError('无法启动麦克风，请检查权限和设备后重试。')
    } finally {
      if (capture.phase !== 'recording') {
        current.current = null
        setPhase('idle')
      }
    }
  }

  useEffect(() => {
    if (phase !== 'recording') return
    const tick = setInterval(() => setRemaining((value) => Math.max(0, value - 1)), 1000)
    const end = setTimeout(() => finish(true), seconds * 1000)
    return () => {
      clearInterval(tick)
      clearTimeout(end)
    }
  }, [phase])

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      const capture = current.current
      // On iOS the system permission prompt itself can make the app inactive.
      if (!capture || state === 'active' || (state === 'inactive' && capture.phase === 'permission'))
        return
      finish(false)
      setError('录音已中断，本段未保存。')
    })
    return () => {
      subscription.remove()
      // The hook releases and stops the native stream on unmount.
      if (current.current) current.current.cancelled = true
      current.current = null
    }
  }, [])

  return { start, finish, remaining, error, phase, active: phase !== 'idle' }
}
