import { useEffect, useRef, useState } from 'react'

// Request permission on a click and release the stream on stop, navigation or dismissal.
export function useRecorder(onClip: (blob: Blob) => void, onError: (reason: string) => void) {
  const [elapsed, setElapsed] = useState(0)
  const [pending, setPending] = useState(false)
  const [recording, setRecording] = useState(false)
  const session = useRef<AbortController | null>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  useEffect(() => {
    // The composer stays mounted during a Studio visit to keep unsent corrections.
    function leave() {
      if (recorder.current?.state === 'recording') {
        recorder.current.stop()
      } else if (!recorder.current && session.current) {
        session.current.abort()
        session.current = null
        setPending(false)
      }
    }
    window.addEventListener('hashchange', leave)
    return () => {
      window.removeEventListener('hashchange', leave)
      session.current?.abort()
    }
  }, [])
  async function record() {
    if (recorder.current?.state === 'recording') {
      recorder.current.stop()
      return
    }
    if (session.current) return
    const current = (session.current = new AbortController())
    setPending(true)
    let stream: MediaStream | undefined
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (current.signal.aborted) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      const mic = (recorder.current = new MediaRecorder(stream))
      const chunks: Blob[] = []
      mic.ondataavailable = (e) => chunks.push(e.data)
      mic.start()
      setElapsed(0)
      setRecording(true)
      const timer = setInterval(() => setElapsed((s) => s + 1), 1000)
      const stop = setTimeout(() => {
        if (mic.state === 'recording') mic.stop()
      }, 9900)
      current.signal.addEventListener('abort', () => {
        clearInterval(timer)
        clearTimeout(stop)
        mic.stream.getTracks().forEach((track) => track.stop())
      })
      mic.onstop = () => {
        if (current.signal.aborted) return
        current.abort()
        session.current = null
        recorder.current = null
        setRecording(false)
        onClip(new Blob(chunks))
      }
    } catch {
      stream?.getTracks().forEach((track) => track.stop())
      session.current = null
      if (!current.signal.aborted) onError('麦克风不可用，请检查权限或导入录音。')
    } finally {
      if (!current.signal.aborted) setPending(false)
    }
  }
  return { record, elapsed, recording, pending }
}
