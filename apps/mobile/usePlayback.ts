import { useCallback, useEffect, useRef, useState } from 'react'
import { fromByteArray } from 'base64-js'
import type { NotaClient } from '@nota/client'
import NativeNota from './specs/NativeNota'

export function usePlayback(client: NotaClient, setError: (message: string) => void) {
  const [playing, setPlaying] = useState('')
  const current = useRef<AbortController | null>(null)

  const stop = useCallback(() => {
    if (!current.current) return
    current.current.abort()
    current.current = null
    NativeNota.stopPlayback()
    setPlaying('')
  }, [])
  useEffect(() => stop, [stop, client])

  async function play(id: string) {
    stop()
    if (playing === id) return
    const request = new AbortController()
    current.current = request
    setPlaying(id)
    const timer = setTimeout(() => request.abort(), 10000)
    try {
      const { uri, headers } = client.audio(id)
      const response = await fetch(uri, {
        headers,
        credentials: 'omit',
        redirect: 'error',
        signal: request.signal,
      })
      if (!response.ok) throw Error()
      const bytes = new Uint8Array(await response.arrayBuffer())
      clearTimeout(timer)
      if (current.current !== request) return
      await NativeNota.playAudio(fromByteArray(bytes))
    } catch {
      if (current.current === request) setError('无法读取录音，请刷新连接后重试。')
    } finally {
      clearTimeout(timer)
      if (current.current === request) {
        current.current = null
        setPlaying('')
      }
    }
  }

  return { playing, play, stop }
}
