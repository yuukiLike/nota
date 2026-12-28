import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, AppState, FlatList, Keyboard, Pressable, Text, TextInput, View } from 'react-native'
import { randomUUID } from 'expo-crypto'
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio'
import { ApiError, NotaClient, type Connection, type State, type Run } from '@nota/client'
import { Brand, Button, ErrorText, ui } from './ui'
import { useVoice } from './useVoice'

const date = (stamp: string) =>
  new Date(stamp).toLocaleString('zh-CN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })

function status(r: Run) {
  if (r.state === 'failed') return '未完成'
  if (r.state !== 'ready') return '处理中'
  if (!r.verified) return '待核对'
  switch (r.proposal) {
    case 'pending':
      return '待确认'
    case 'expired':
      return '已过期'
    case 'cancelled':
      return '已放弃'
    case 'confirmed':
      return '已创建待办'
    default:
      return '已记录'
  }
}

function Note({
  run,
  disabled,
  decide,
  play,
  playing,
}: {
  run: Run
  disabled: boolean
  decide: (action: 'verify' | 'cancel' | 'confirm') => void
  play: () => void
  playing: boolean
}) {
  const title = run.result?.proposal?.title || run.result?.summary || run.input
  return (
    <View style={ui.card}>
      <View style={[ui.row, ui.spread]}>
        <Text style={ui.muted}>{date(run.created)}</Text>
        <Text style={ui.label}>{status(run)}</Text>
      </View>
      <Text style={ui.subtitle}>{title || '正在转写录音…'}</Text>
      {!!run.input && title !== run.input && (
        <Text selectable style={ui.body}>
          原话 · {run.input}
        </Text>
      )}
      {run.result?.sources.map((note) => (
        <View style={ui.quote} key={note.id}>
          <Text style={ui.muted}>引用原话</Text>
          <Text style={ui.body}>{note.text}</Text>
        </View>
      ))}
      {!!run.failure && <Text style={ui.error}>{run.failure} · 已退还额度</Text>}
      {(run.audio || (!run.verified && run.state === 'ready')) && (
        <View style={ui.row}>
          {run.audio && (
            <Button label={playing ? '停止播放' : '回听录音'} disabled={disabled} onPress={play} />
          )}
          {!run.verified && run.state === 'ready' && (
            <Button disabled={disabled} label="原话无误" onPress={() => decide('verify')} />
          )}
        </View>
      )}
      {run.proposal === 'pending' && (
        <>
          <Text style={ui.muted}>
            {run.verified ? '确认后将加入待办' : '请先核对原话'}
            {run.expires && ' · ' + date(run.expires) + ' 前有效'}
          </Text>
          <View style={ui.row}>
            <Button
              primary
              label="确认创建"
              disabled={disabled || !run.verified}
              onPress={() => decide('confirm')}
            />
            <Button label="放弃" disabled={disabled} onPress={() => decide('cancel')} />
          </View>
        </>
      )}
    </View>
  )
}

type Draft = { text: string; wav?: string; duration?: number }
export default function Notebook({
  connection,
  onExit,
}: {
  connection: Connection
  onExit: (message: string) => Promise<void>
}) {
  const client = useMemo(() => new NotaClient(connection), [connection])
  const [state, setState] = useState<State>()
  const [device, setDevice] = useState<Awaited<ReturnType<NotaClient['device']>>>()
  const [draft, setDraft] = useState<Draft>({ text: '' })
  const voice = useVoice((recording) => setDraft((previous) => ({ ...previous, ...recording })))
  const [working, setBusy] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const busy = working || voice.active
  const [error, setError] = useState('')
  const [tasks, setTasks] = useState(false)
  const [playing, setPlaying] = useState('')
  const [active, setActive] = useState(true)
  const player = useAudioPlayer(null, { allowsExternalPlayback: false })
  const audio = useAudioPlayerStatus(player)
  const sending = useRef(false)
  const pending = useRef<{ draft: Draft; key: string } | null>(null)
  const revision = useRef(0)
  useEffect(() => {
    if (pending.current?.draft !== draft) pending.current = null
  }, [draft])

  const fail = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) {
        void onExit('连接已失效，请在电脑重新生成配对码。')
        return
      }
      setError(e instanceof ApiError ? e.message : '请求失败，请检查服务地址和网络后重试。')
    },
    [onExit],
  )

  // Discard a refresh if a newer refresh or sign-out has started in the meantime.
  const refresh = useCallback(
    async (checkDevice = false) => {
      const version = ++revision.current
      try {
        const [data, device] = await Promise.all([
          client.state(),
          checkDevice ? client.device() : undefined,
        ])
        if (version !== revision.current) return
        if (device) setDevice(device)
        setState(data)
        setError('')
      } catch (e) {
        if (version === revision.current) fail(e)
      }
    },
    [client, fail],
  )
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setActive(s === 'active'))
    return () => {
      sub.remove()
      revision.current++
    }
  }, [])
  useEffect(() => {
    if (active) void refresh(true)
    else {
      revision.current++
      setState(undefined)
      player.pause()
      setPlaying('')
    }
  }, [active, refresh, player])
  useEffect(() => {
    if (!active || busy || !state || error) return
    const waiting = state.runs.some((r) => r.state === 'queued' || r.state === 'running')
    const timer = setTimeout(refresh, waiting ? 1000 : 30000)
    return () => clearTimeout(timer)
  }, [state, busy, refresh, active, error])

  useEffect(() => {
    if (audio.didJustFinish) setPlaying('')
  }, [audio.didJustFinish])
  useEffect(() => {
    if (!playing || audio.isLoaded) return
    const timer = setTimeout(() => {
      player.pause()
      setPlaying('')
      setError('无法读取录音，请刷新连接后重试。')
    }, 10000)
    return () => clearTimeout(timer)
  }, [playing, audio.isLoaded, player])

  function play(id: string) {
    if (playing === id) {
      player.pause()
      setPlaying('')
      return
    }
    player.replace(client.audio(id))
    setPlaying(id)
    player.play()
  }

  async function perform(work: () => Promise<void>, reload = true) {
    if (sending.current) return
    sending.current = true
    revision.current++
    setBusy(true)
    setError('')
    try {
      await work()
      if (reload) await refresh()
    } catch (e) {
      fail(e)
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  function preview() {
    const { wav } = draft
    if (!device?.asr || !device.localAsr || !draft.duration || !wav || draft.text || busy) return
    Keyboard.dismiss()
    void perform(async () => {
      setPreviewing(true)
      try {
        const text = await client.preview(wav)
        // A late response must never replace edits or a different recording.
        setDraft((current) => (current === draft && !current.text ? { ...current, text } : current))
      } finally {
        setPreviewing(false)
      }
    }, false)
  }
  function submit() {
    Keyboard.dismiss()
    void perform(async () => {
      // A lost HTTP response must not spend a second slot for the same draft.
      if (pending.current?.draft !== draft) pending.current = { draft, key: randomUUID() }
      await client.submit({ text: draft.text, wav: draft.wav }, pending.current.key)
      pending.current = null
      setDraft({ text: '' })
    })
  }
  function disconnect() {
    Alert.alert('断开此手机？', '本机登录信息将被清除，便签与待办仍保留在电脑上。', [
      { text: '取消', style: 'cancel' },
      {
        text: '断开',
        style: 'destructive',
        onPress: () =>
          perform(async () => {
            let notice = ''
            try {
              await client.disconnect()
            } catch {
              notice = '已退出本机，请在电脑撤销此手机的连接。'
            }
            await onExit(notice)
          }, false),
      },
    ])
  }
  const todos = state?.todos ?? []
  const exhausted = (state?.used ?? 0) >= 10
  const header = (
    <View style={{ gap: 16 }}>
      <View style={[ui.row, ui.spread]}>
        <Brand />
        <Button label="断开连接" disabled={busy} onPress={disconnect} />
      </View>
      <View style={{ gap: 4 }}>
        <Text style={ui.muted}>
          {connection.owner} · {state ? '今天已用 ' + state.used + ' / 10 次' : '正在连接服务'}
        </Text>
        <Text style={ui.title}>{tasks ? '我的待办' : '随手记'}</Text>
      </View>
      <View style={ui.row}>
        <Button primary={!tasks} label="便签" disabled={busy} onPress={() => setTasks(false)} />
        <Button
          primary={tasks}
          disabled={busy}
          label={'待办 · ' + todos.filter((t) => !t.done).length}
          onPress={() => setTasks(true)}
        />
        <Button label="刷新" disabled={busy} onPress={() => refresh(true)} />
      </View>
      <ErrorText message={error} />
      {state && device && !tasks && (
        <View style={ui.card}>
          <TextInput
            style={[ui.body, { minHeight: 90, textAlignVertical: 'top' }]}
            multiline
            maxLength={2000}
            accessibilityLabel="便签原话"
            placeholder={
              draft.duration
                ? device.asr
                  ? '留空可自动转写，或填写原话'
                  : '请填入刚才说的原话'
                : '记下想法，或请我帮你建条待办…'
            }
            placeholderTextColor="#71817b"
            value={draft.text}
            editable={!busy && (!draft.wav || !!draft.duration)}
            onChangeText={(text) => setDraft({ ...draft, text })}
          />
          {voice.active ? (
            <View style={ui.quote}>
              <Text style={ui.subtitle}>
                {voice.phase === 'recording'
                  ? '正在录音 · 还剩 ' + voice.remaining + ' 秒'
                  : '正在准备麦克风…'}
              </Text>
              <View style={ui.row}>
                <Button
                  primary
                  label="停止录音"
                  disabled={voice.phase !== 'recording'}
                  onPress={() => voice.finish(true)}
                />
                <Button label="取消录音" onPress={() => voice.finish(false)} />
              </View>
            </View>
          ) : draft.duration ? (
            <View style={ui.quote}>
              <View style={[ui.row, ui.spread]}>
                <Text style={ui.label}>录音 {draft.duration.toFixed(1)} 秒 · 待提交</Text>
                <Button
                  label="移除录音"
                  disabled={busy}
                  onPress={() => setDraft({ text: draft.text })}
                />
              </View>
              {device.asr && device.localAsr ? (
                draft.text ? (
                  <Text style={ui.muted}>
                    请核对人名、数字和「不要」等否定词。可在上方修改原话，再点提交。
                  </Text>
                ) : (
                  <>
                    <Text style={ui.muted}>
                      点「试转写」将录音发到你的 Nota
                      电脑，可在提交前改字，不扣次数。直接提交也会在电脑上转写。
                    </Text>
                    <Button
                      label={previewing ? '正在转写…' : '试转写'}
                      disabled={busy}
                      onPress={preview}
                    />
                  </>
                )
              ) : (
                <Text style={ui.muted}>
                  {device.asr
                    ? '原话留空时，提交后录音将发送给转写服务。'
                    : '当前未开启转写，请手动填写原话。'}
                </Text>
              )}
            </View>
          ) : draft.wav ? (
            <Text style={ui.muted}>已附合成录音。提交后可回听、核对，再决定是否创建。</Text>
          ) : (
            <>
              <ErrorText message={voice.error} />
              <Text style={ui.muted}>
                最多录 9 秒，点击{device.asr && device.localAsr ? '试转写或提交' : '提交'}
                才上传。请先征得在场人的同意。
              </Text>
            </>
          )}
          <Text style={ui.muted}>提交后由{device.model}处理，使用 1 次额度。</Text>
          {exhausted && <Text style={ui.muted}>今天的额度已用完，上海时间零点恢复。</Text>}
          {!voice.active && (
            <View style={[ui.row, ui.spread]}>
              {!draft.wav && (
                <Button
                  label="录音"
                  disabled={busy || (exhausted && !(device.asr && device.localAsr))}
                  onPress={() => {
                    Keyboard.dismiss()
                    player.pause()
                    setPlaying('')
                    void voice.start()
                  }}
                />
              )}
              {draft.text || draft.wav ? (
                <Button label="清空" disabled={busy} onPress={() => setDraft({ text: '' })} />
              ) : (
                <Button
                  label="试用录音样本"
                  disabled={busy}
                  onPress={() => perform(async () => setDraft(await client.example('direct')), false)}
                />
              )}
              <Button
                primary
                label="提交"
                disabled={busy || exhausted || (!draft.text.trim() && !(draft.wav && device.asr))}
                onPress={submit}
              />
            </View>
          )}
        </View>
      )}
      {state && <Text style={ui.subtitle}>{tasks ? '待办清单' : '最近记录'}</Text>}
    </View>
  )
  if (!active)
    return (
      <View style={ui.stack}>
        <Brand />
      </View>
    )
  return (
    <FlatList<Run | State['todos'][number]>
      key={String(tasks)}
      data={tasks ? todos : state?.runs}
      contentContainerStyle={ui.stack}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      keyExtractor={(item) => item.id}
      ListHeaderComponent={header}
      ListEmptyComponent={
        state ? (
          <Text style={ui.muted}>
            {tasks ? '确认一条待办后，就可以在这里勾选。' : '试用一次录音样本，熟悉第一条便签。'}
          </Text>
        ) : undefined
      }
      renderItem={({ item }) =>
        'done' in item ? (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: item.done, disabled: busy }}
            style={[ui.card, ui.row]}
            disabled={busy}
            onPress={() => perform(() => client.toggle(item.id, !item.done))}
          >
            <Text style={ui.label}>{item.done ? '✓' : '○'}</Text>
            <Text
              style={[
                ui.body,
                { flex: 1 },
                item.done && { textDecorationLine: 'line-through', color: '#52655e' },
              ]}
            >
              {item.title}
            </Text>
          </Pressable>
        ) : (
          <Note
            run={item}
            disabled={busy}
            playing={playing === item.id}
            play={() => play(item.id)}
            decide={(action) => perform(() => client.decide(item.id, action))}
          />
        )
      }
    />
  )
}
