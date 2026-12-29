import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'

type Source = 'button' | 'keyboard'
type Capture = { source: Source; controller: AbortController; mic?: MediaRecorder }

export function useRecorder(
  onClip: (blob: Blob) => void,
  onError: (reason: string) => void,
  holdToTalk = false,
) {
  const [elapsed, setElapsed] = useState(0)
  const [source, setSource] = useState<Source>()
  const [recording, setRecording] = useState(false)
  const session = useRef<Capture | null>(null)
  const stop = useCallback((keyboardOnly = false) => {
    const current = session.current
    if (!current || (keyboardOnly && current.source !== 'keyboard')) return
    if (current.mic) {
      if (current.mic.state === 'recording') current.mic.stop()
      // A hidden page can delay onstop. Release its microphone immediately.
      current.mic.stream.getTracks().forEach((track) => track.stop())
      return
    }
    // Releasing during the permission prompt must never start a late recording.
    current.controller.abort()
    session.current = null
    setSource(undefined)
  }, [])
  useEffect(() => {
    // The composer stays mounted during a Studio visit to keep unsent corrections.
    const leave = () => stop()
    window.addEventListener('hashchange', leave)
    return () => {
      window.removeEventListener('hashchange', leave)
      session.current?.controller.abort()
      session.current = null
    }
  }, [stop])

  async function start(source: Source) {
    if (session.current) return
    const controller = new AbortController()
    const current: Capture = { source, controller }
    session.current = current
    setSource(source)
    setElapsed(0)
    let stream: MediaStream | undefined
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (controller.signal.aborted) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      const mic = (current.mic = new MediaRecorder(stream))
      const chunks: Blob[] = []
      mic.ondataavailable = (e) => chunks.push(e.data)
      mic.start()
      setRecording(true)
      const timer = setInterval(() => setElapsed((s) => s + 1), 1000)
      const limit = setTimeout(() => {
        if (mic.state === 'recording') mic.stop()
      }, 9900)
      controller.signal.addEventListener('abort', () => {
        clearInterval(timer)
        clearTimeout(limit)
        mic.stream.getTracks().forEach((track) => track.stop())
      })
      mic.onstop = () => {
        if (controller.signal.aborted) return
        controller.abort()
        session.current = null
        setSource(undefined)
        setRecording(false)
        onClip(new Blob(chunks))
      }
    } catch {
      stream?.getTracks().forEach((track) => track.stop())
      if (controller.signal.aborted) return
      session.current = null
      setSource(undefined)
      onError('麦克风不可用，请检查权限或导入录音。')
    }
  }

  const beginHold = useEffectEvent(() => {
    if (!holdToTalk || session.current || document.hidden || !document.hasFocus()) return
    if (document.querySelector('dialog[open]')) return
    onError('')
    void start('keyboard')
  })
  // A failed previous submit can disable new presses while this one is held.
  // Keep listening for the matching release instead of cutting the clip short.
  const listen = holdToTalk || source === 'keyboard'
  useEffect(() => {
    if (!listen) return
    const listeners = new AbortController()
    const { signal } = listeners
    let timer: number | undefined
    function release() {
      window.clearTimeout(timer)
      timer = undefined
      stop(true)
    }
    function down(e: KeyboardEvent) {
      if (e.code !== 'AltRight') {
        release()
        return
      }
      if (e.repeat || e.isComposing || e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey) return
      if (!e.isTrusted || session.current || timer !== undefined) return
      // Give ordinary Option shortcuts a chance to complete without opening the mic.
      timer = window.setTimeout(beginHold, 180)
    }
    function up(e: KeyboardEvent) {
      if (e.code === 'AltRight') release()
    }
    window.addEventListener('keydown', down, { signal })
    window.addEventListener('keyup', up, { capture: true, signal })
    window.addEventListener('blur', release, { signal })
    window.addEventListener('pagehide', release, { signal })
    window.addEventListener('hashchange', release, { signal })
    document.addEventListener('visibilitychange', release, { signal })
    return () => {
      listeners.abort()
      release()
    }
  }, [listen, stop])

  function record() {
    if (session.current) stop()
    else void start('button')
  }
  return { record, elapsed, recording, pending: !!source && !recording, held: source === 'keyboard' }
}
