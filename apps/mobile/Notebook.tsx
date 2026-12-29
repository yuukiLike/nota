import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  AppState,
  FlatList,
  Keyboard,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native'
import { randomUUID } from 'expo-crypto'
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio'
import {
  ApiError,
  NotaClient,
  citationTitle,
  formatReminderTime,
  type Connection,
  type DeviceSource,
  type State,
  type Run,
} from '@nota/client'
import { Brand, Button, ErrorText, ui } from './ui'
import { useVoice } from './useVoice'
import { useHistory } from './useHistory'
import { watchForeground } from './sync'
import { reminders } from './notifications'
import { canSaveApple, type ReminderState, type ReminderStatus } from './reminders'
import { apple } from './apple'
import { AppleExport, CalendarTime } from './AppleExport'
import { recordings } from './recordingStorage'
import { retryNotice, type Recording } from './retry'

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
  if (!r.verified && !r.proposal) return '待核对'
  switch (r.proposal) {
    case 'pending':
      return '待确认'
    case 'expired':
      return '已过期'
    case 'cancelled':
      return '已放弃'
    case 'confirmed':
      if (r.result?.proposal?.calendar) return '日程已存入 Nota'
      return r.result?.proposal?.remindAt ? '提醒已保存' : '已创建待办'
    default:
      if (r.result?.kind === 'answer') return '已回答'
      return r.result?.events.length ? '已查询' : '已记录'
  }
}

function Sources({
  sources,
  history,
  disabled,
}: {
  sources: DeviceSource[]
  history: ReturnType<typeof useHistory>
  disabled: boolean
}) {
  return (
    <ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>
      <Button
        label="全部来源"
        primary={!history.deviceId}
        disabled={disabled}
        onPress={() => history.setDeviceId()}
      />
      {sources.map(({ id, kind, label }) => {
        const value = id ?? kind
        return (
          <Button
            key={value}
            label={label}
            primary={history.deviceId === value}
            disabled={disabled}
            onPress={() => history.setDeviceId(value)}
          />
        )
      })}
    </ScrollView>
  )
}

function Reminder({
  time,
  done,
  status,
  disabled,
  enable,
}: {
  time: string
  done?: boolean
  status?: ReminderStatus
  disabled: boolean
  enable: () => void
}) {
  const retry = status === 'failed' || status === 'denied'
  const message =
    !reminders && status !== 'other'
      ? '本机不支持定时通知'
      : {
          scheduled: '已安排本机通知',
          unconfirmed: '已安排本机通知，归属待核对',
          other: '已指定其他手机提醒',
          failed: '未能核实本机通知，请重试',
          denied: '请在系统设置中允许通知，再重试',
          off: '本机通知未开启',
          elapsed: '提醒时间已过',
        }[status ?? 'off']
  return (
    <View style={ui.quote}>
      <Text style={ui.label}>{formatReminderTime(time)} · 上海时间</Text>
      <Text style={ui.muted}>{done ? '待办已完成' : '电脑已保存 · ' + message}</Text>
      {!done && reminders && (retry || status === 'off' || status === 'other') && (
        <View style={ui.row}>
          {status === 'denied' && (
            <Button
              disabled={disabled}
              label="打开设置"
              onPress={() =>
                Linking.openSettings().catch(() =>
                  Alert.alert('请手动打开系统设置，允许 Nota 发送通知。'),
                )
              }
            />
          )}
          <Button
            disabled={disabled}
            label={status === 'other' ? '改由本机提醒' : retry ? '重试本机通知' : '在本机开启提醒'}
            onPress={enable}
          />
        </View>
      )}
    </View>
  )
}

function Note({
  run,
  disabled,
  decide,
  play,
  playing,
  details,
}: {
  run: Run
  disabled: boolean
  decide: (action: 'verify' | 'cancel' | 'confirm' | 'apple') => void
  play: () => void
  playing: boolean
  details?: React.ReactNode
}) {
  const title = run.result?.proposal?.title || run.result?.summary || run.input
  const remindAt = run.result?.proposal?.remindAt
  const calendar = run.result?.proposal?.calendar
  const canVerify = !run.verified && run.state === 'ready' && run.proposal !== 'pending'
  const nativeCalendar = !!calendar && !!apple
  return (
    <View style={ui.card}>
      <View style={[ui.row, ui.spread]}>
        <Text style={ui.muted}>{date(run.created)}</Text>
        <Text style={ui.label}>{status(run)}</Text>
      </View>
      {run.source && <Text style={ui.muted}>来自 {run.source.label}</Text>}
      <Text selectable style={ui.subtitle}>
        {title || '正在转写录音…'}
      </Text>
      {details ??
        (calendar ? (
          <CalendarTime event={calendar} />
        ) : remindAt ? (
          <Text style={ui.label}>提醒时间 · {formatReminderTime(remindAt)}（上海时间）</Text>
        ) : null)}
      {!!run.input && title !== run.input && (
        <Text selectable style={ui.body}>
          原话 · {run.input}
        </Text>
      )}
      {run.result?.sources.map((note) => (
        <View style={ui.quote} key={note.id}>
          <Text style={ui.muted}>{citationTitle(run, note.id)}</Text>
          <Text style={ui.body}>{note.text}</Text>
        </View>
      ))}
      {!!run.failure && <Text style={ui.error}>{run.failure} · 已退还额度</Text>}
      {(run.audio || canVerify) && (
        <View style={ui.row}>
          {run.audio && (
            <Button label={playing ? '停止播放' : '回听录音'} disabled={disabled} onPress={play} />
          )}
          {canVerify && <Button disabled={disabled} label="原话无误" onPress={() => decide('verify')} />}
        </View>
      )}
      {run.proposal === 'pending' && run.result?.proposal && (
        <>
          <Text style={ui.muted}>
            {!run.verified && '保存时一并确认录音原话。'}
            {remindAt &&
              (reminders
                ? '「确认提醒」会申请 Nota 本机通知。提醒内容可能显示在锁定屏幕上。'
                : '本机不支持定时通知。')}
            {run.expires && date(run.expires) + ' 前有效'}
          </Text>
          {nativeCalendar && <AppleExport calendar disabled={disabled} save={() => decide('apple')} />}
          <View style={ui.row}>
            <Button
              primary={!nativeCalendar}
              label={calendar ? '仅存入 Nota' : remindAt ? '确认提醒' : '确认创建'}
              disabled={disabled}
              onPress={() => decide('confirm')}
            />
            <Button label="放弃" disabled={disabled} onPress={() => decide('cancel')} />
          </View>
          {!calendar && (
            <AppleExport calendar={false} disabled={disabled} save={() => decide('apple')} />
          )}
        </>
      )}
    </View>
  )
}

type Draft = { text: string; wav?: string; recordingId?: string; duration?: number }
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
  const localAsr = device?.asr && device.localAsr
  const [draft, setDraft] = useState<Draft>({ text: '' })
  const [retry, setRetry] = useState<Recording | 'unreadable' | null>()
  const [retryInfo, setRetryInfo] = useState('')
  const voice = useVoice((recording) => {
    const recordingId = randomUUID()
    setDraft((previous) => ({ ...previous, ...recording, recordingId }))
  })
  const [working, setBusy] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const busy = working || voice.active
  const [error, setError] = useState('')
  const [syncError, setSyncError] = useState('')
  const [view, setView] = useState<'notes' | 'history' | 'tasks'>('notes')
  const tasks = view === 'tasks'
  const browsing = view === 'history'
  const [local, setLocal] = useState<ReminderState>({ byRun: {}, warning: '' })
  const [playing, setPlaying] = useState('')
  const [active, setActive] = useState(() => AppState.currentState === 'active')
  const player = useAudioPlayer(null, { allowsExternalPlayback: false })
  const audio = useAudioPlayerStatus(player)
  const sending = useRef(false)
  const pending = useRef<{ draft: Draft; key: string } | null>(null)
  const sync = useRef<ReturnType<typeof watchForeground>>(undefined)
  const leaving = useRef(false)
  useEffect(() => {
    if (pending.current?.draft !== draft) pending.current = null
  }, [draft])

  const processing = device?.processing
  useEffect(() => {
    if (!processing) return
    let stopped = false
    setRetry(undefined)
    recordings.restore(connection, processing).then(
      (copy) => {
        if (!stopped) setRetry(copy)
      },
      () => {
        if (!stopped) setRetry('unreadable')
      },
    )
    return () => {
      stopped = true
    }
  }, [connection, processing])

  const clearRetry = useCallback(async (notice = '') => {
    setRetry(null)
    setRetryInfo(notice)
    try {
      await recordings.clear()
    } catch {
      setRetry('unreadable')
    }
  }, [])
  const resolved =
    retry && retry !== 'unreadable' && state && processing && processing === retry.processing
      ? retryNotice(retry, processing, state.runs)
      : ''
  useEffect(() => {
    // A receipt can arrive through synchronization before the HTTP reply.
    // Keep the editable draft independent from this read-only retry copy.
    if (resolved && !busy && !leaving.current) void clearRetry(resolved)
  }, [resolved, busy, clearRetry])

  const fail = useCallback(
    (e: unknown, automatic = false) => {
      if (leaving.current) return
      if (e instanceof ApiError && e.status === 401) {
        leaving.current = true
        sync.current?.stop()
        void onExit('连接已失效，请在电脑重新生成配对码。')
        return
      }
      const message = e instanceof ApiError ? e.message : '请求失败，请检查服务地址和网络后重试。'
      if (automatic) setSyncError(message)
      else setError(message)
    },
    [onExit],
  )
  const history = useHistory(client, active && browsing && !!state, fail)
  const { reload: reloadHistory } = history
  const hasQuery = !!history.query.trim() || !!history.deviceId
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setActive(s === 'active'))
    return () => sub.remove()
  }, [])
  useEffect(() => {
    if (!active) {
      setState(undefined)
      player.pause()
      setPlaying('')
      return
    }
    if (leaving.current) return
    sync.current = watchForeground({
      client,
      reminders,
      writing: () => sending.current,
      reloadHistory,
      apply(data, device, local) {
        if (device) setDevice(device)
        if (local) setLocal(local)
        setState(data)
        setSyncError('')
      },
      fail: (e) => fail(e, true),
    })
    return () => {
      sync.current?.stop()
      sync.current = undefined
    }
  }, [active, client, fail, reloadHistory, player])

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

  async function perform(work: () => Promise<void>, waitForRefresh = true) {
    if (sending.current || leaving.current) return
    sending.current = true
    sync.current?.invalidate()
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (e) {
      fail(e)
      waitForRefresh = false
    } finally {
      sending.current = false
      const refreshed = sync.current?.refresh()
      if (waitForRefresh) await refreshed
      setBusy(false)
    }
  }
  function preview() {
    const { wav } = draft
    if (!localAsr || !draft.duration || !wav || draft.text || busy) return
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
  async function sendRecording(recording: Recording, original?: Draft) {
    if (!processing || !state) return
    if (original) {
      if (retry !== null) return
      setRetryInfo('')
      try {
        await recordings.save(connection, recording)
      } catch {
        await clearRetry()
        throw new ApiError('无法安全暂存录音，本次未发送。请检查本机存储后重试。')
      }
      if (leaving.current) return
    }
    const result = await recordings.send(client, recording, processing, state.runs)
    if (leaving.current) return
    if (result.pending) setRetry(recording)
    else {
      setRetry(result.cleanupFailed ? 'unreadable' : null)
      setRetryInfo(result.notice ?? '')
    }
    if (original && (result.pending || !result.error))
      setDraft((current) => (current === original ? { text: '' } : current))
    if (result.error && !result.pending) throw result.error
  }
  function submit() {
    Keyboard.dismiss()
    void perform(async () => {
      // A lost HTTP response must not spend a second slot for the same draft.
      if (pending.current?.draft !== draft) pending.current = { draft, key: randomUUID() }
      const key = pending.current.key
      if (draft.wav) {
        if (!processing || !draft.recordingId) return
        return sendRecording(
          {
            input: { text: draft.text, wav: draft.wav, recordingId: draft.recordingId },
            key,
            created: Date.now(),
            processing,
          },
          draft,
        )
      }
      await client.submit({ text: draft.text }, key)
      pending.current = null
      setDraft((current) => (current === draft ? { text: '' } : current))
    })
  }
  function disconnect() {
    Alert.alert(
      '断开此手机？',
      '本机登录信息、待重试录音和定时通知将被清除，便签与待办仍保留在电脑上。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '断开',
          style: 'destructive',
          onPress: () =>
            perform(async () => {
              leaving.current = true
              sync.current?.stop()
              let notice = ''
              try {
                await client.disconnect()
              } catch {
                notice = '已退出本机，请在电脑撤销此手机的连接。'
              }
              await onExit(notice)
            }),
        },
      ],
    )
  }
  async function enableReminder(run: string, takeover = false) {
    if (!reminders || leaving.current || AppState.currentState !== 'active') return
    const snapshot = await client.state()
    if (leaving.current || AppState.currentState !== 'active') return
    const status = await reminders.enable(snapshot.todos, run, client, takeover)
    if (!status || leaving.current) return
    if (AppState.currentState === 'active') setState(snapshot)
    setLocal((previous) => ({
      byRun: { ...previous.byRun, [run]: status },
      warning:
        status === 'unconfirmed'
          ? '本机已排期，尚未确认由哪台手机提醒。请联网后刷新核对，多台手机可能同时响起。'
          : previous.warning,
    }))
  }
  async function saveApple(run: string, calendar: boolean, recover = false) {
    if (!apple || leaving.current || AppState.currentState !== 'active') return
    try {
      const snapshot = await client.state()
      if (leaving.current || AppState.currentState !== 'active') return
      setState(snapshot)
      const todo = snapshot.todos.find((item) => item.run === run)
      if (!todo || !!todo.calendar !== calendar) throw new ApiError('内容已变，请刷新后重新核对。')
      if (todo.apple === 'saved') return
      if (todo.apple === undefined) throw new ApiError('请升级 Nota 服务后再导出。')
      if (!canSaveApple(todo) || recover !== (todo.apple === 'here'))
        throw new ApiError('导出状态已变化，请核对这条待办。')

      function mark(status: 'here' | 'saved') {
        setState(
          (current) =>
            current && {
              ...current,
              todos: current.todos.map((item) => (item.run === run ? { ...item, apple: status } : item)),
            },
        )
      }
      await apple.save(client, todo, async () => {
        // EventKit already has the alarm, even when the final receipt is lost.
        mark('here')
        if (todo.remind_at)
          await reminders?.cancel(run, 'apple').catch(() =>
            setLocal((old) => ({
              ...old,
              warning: '未能取消 Nota 本机通知，可能重复响起，请刷新核对。',
            })),
          )
      })
      mark('saved')
    } catch (e) {
      if (leaving.current) return
      if (e instanceof ApiError && e.status === 401) throw e
      const message = e instanceof ApiError ? e.message : '无法核实导出结果，请刷新核对。'
      if (e instanceof ApiError && e.status === 403) {
        Alert.alert('已保存在 Nota', message, [
          { text: '稍后再试', style: 'cancel' },
          {
            text: '打开设置',
            onPress: () => Linking.openSettings().catch(() => Alert.alert('请手动打开系统设置。')),
          },
        ])
      } else Alert.alert('已保存在 Nota', message)
    }
  }
  const todos = state?.todos ?? []
  const todosByRun = new Map(todos.map((t) => [t.run, t]))
  function details(run: string) {
    const todo = todosByRun.get(run)
    if (!todo) return
    return (
      <>
        {todo.calendar && <CalendarTime event={todo.calendar} />}
        {todo.remind_at &&
          (todo.apple && todo.apple !== 'off' ? (
            <Text style={ui.label}>{formatReminderTime(todo.remind_at)} · 上海时间</Text>
          ) : (
            <Reminder
              time={todo.remind_at}
              done={todo.done}
              status={local.byRun[run] ?? (todo.notification === 'other' ? 'other' : undefined)}
              disabled={busy}
              enable={() => {
                if (todo.notification !== 'other') return perform(() => enableReminder(run))
                Alert.alert(
                  '改由本机提醒？',
                  '原手机下次同步时会取消通知。若它处于离线或后台，仍可能响起。',
                  [
                    { text: '取消', style: 'cancel' },
                    { text: '改由本机提醒', onPress: () => perform(() => enableReminder(run, true)) },
                  ],
                )
              }}
            />
          ))}
        <AppleExport
          todo={todo}
          calendar={!!todo.calendar}
          disabled={busy}
          save={() => perform(() => saveApple(run, !!todo.calendar, todo.apple === 'here'))}
        />
      </>
    )
  }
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
        <Text style={ui.title}>{tasks ? '我的待办' : browsing ? '对话记录' : '随手记'}</Text>
      </View>
      <View style={ui.row}>
        <Button
          primary={view === 'notes'}
          label="便签"
          disabled={busy}
          onPress={() => setView('notes')}
        />
        <Button primary={browsing} label="历史" disabled={busy} onPress={() => setView('history')} />
        <Button
          primary={tasks}
          disabled={busy}
          label={'待办 · ' + todos.filter((t) => !t.done).length}
          onPress={() => setView('tasks')}
        />
        <Button
          label="刷新"
          disabled={busy}
          onPress={() => {
            setError('')
            void sync.current?.refresh(true)
          }}
        />
      </View>
      <ErrorText message={error} />
      <ErrorText message={syncError} />
      <ErrorText message={local.warning} />
      {Platform.OS === 'ios' &&
        !apple &&
        (todos.length > 0 || state?.runs.some((r) => r.proposal === 'pending')) && (
          <Text style={ui.muted}>写入 Apple 提醒事项或日历需要安装 Nota 的 iOS 原生版。</Text>
        )}
      {browsing && <ErrorText message={history.error} />}
      {browsing && (
        <TextInput
          accessibilityLabel="搜索对话记录"
          style={ui.field}
          maxLength={2000}
          placeholder="搜索原话、摘要和待办"
          placeholderTextColor="#71817b"
          clearButtonMode="while-editing"
          returnKeyType="search"
          editable={!busy}
          value={history.query}
          onChangeText={history.setQuery}
          onSubmitEditing={() => Keyboard.dismiss()}
        />
      )}
      {browsing && !!state?.sources?.length && (
        <Sources sources={state.sources} history={history} disabled={busy} />
      )}
      {state && view === 'notes' && !!retryInfo && <Text style={ui.muted}>{retryInfo}</Text>}
      {state &&
        view === 'notes' &&
        retry &&
        (retry === 'unreadable' || retry.processing === processing) &&
        !resolved && (
          <View style={ui.card}>
            <Text style={ui.subtitle}>上次提交的录音</Text>
            {retry === 'unreadable' ? (
              <Text style={ui.body}>
                本机副本已丢失、无法读取或处理模式已变。请先到历史中核对，再清除本机副本。
              </Text>
            ) : (
              <>
                <Text style={ui.body}>{retry.input.text || '录音待转写'}</Text>
                <Text style={ui.muted}>
                  {date(new Date(retry.created).toISOString())}{' '}
                  未收到回执，本机已加密暂存。原样重试不会重复扣次数。
                </Text>
              </>
            )}
            <View style={ui.row}>
              {retry !== 'unreadable' && (
                <Button
                  primary
                  label="原样重试"
                  disabled={busy}
                  onPress={() => perform(() => sendRecording(retry))}
                />
              )}
              <Button
                label="清除本机副本"
                disabled={busy}
                onPress={() =>
                  Alert.alert('清除待重试录音？', '这台手机将无法再重试，已提交的便签不受影响。', [
                    { text: '取消', style: 'cancel' },
                    { text: '清除', style: 'destructive', onPress: () => void clearRetry() },
                  ])
                }
              />
            </View>
          </View>
        )}
      {state && device && view === 'notes' && (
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
              {localAsr ? (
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
          ) : retry ? (
            <Text style={ui.muted}>可以继续打字。处理上方录音后可再录一段。</Text>
          ) : (
            <>
              <ErrorText message={voice.error} />
              <Text style={ui.muted}>
                最多录 9 秒，点击{localAsr ? '试转写或提交' : '提交'}
                才上传。请先征得在场人的同意。
              </Text>
            </>
          )}
          <Text style={ui.muted}>提交后由{device.model}处理，使用 1 次额度。</Text>
          {exhausted && <Text style={ui.muted}>今天的额度已用完，上海时间零点恢复。</Text>}
          {!voice.active && (
            <View style={[ui.row, ui.spread]}>
              {!draft.wav && retry === null && (
                <Button
                  label="录音"
                  disabled={busy || (exhausted && !localAsr)}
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
              ) : retry === null ? (
                <Button
                  label="试用录音样本"
                  disabled={busy}
                  onPress={() =>
                    perform(async () => {
                      const sample = await client.example('direct')
                      setDraft({ ...sample, recordingId: randomUUID() })
                    }, false)
                  }
                />
              ) : null}
              <Button
                primary
                label="提交"
                disabled={
                  busy ||
                  exhausted ||
                  (!!draft.wav && retry !== null) ||
                  (!draft.text.trim() && !(draft.wav && device.asr))
                }
                onPress={submit}
              />
            </View>
          )}
        </View>
      )}
      {state && (
        <Text style={ui.subtitle}>
          {tasks ? '待办清单' : browsing ? (hasQuery ? '搜索结果' : '全部对话') : '最近记录'}
        </Text>
      )}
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
      key={view}
      data={state && (tasks ? todos : browsing ? history.items : state.runs)}
      contentContainerStyle={ui.stack}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      keyExtractor={(item) => item.id}
      ListHeaderComponent={header}
      ListEmptyComponent={
        state && !error && !(browsing && (history.loading || history.error)) ? (
          <Text style={ui.muted}>
            {tasks
              ? '确认一条待办后，就可以在这里勾选。'
              : browsing
                ? hasQuery
                  ? '没有找到相关对话，请调整来源或关键词。'
                  : '还没有对话记录。'
                : '试用一次录音样本，熟悉第一条便签。'}
          </Text>
        ) : undefined
      }
      ListFooterComponent={
        browsing && (history.loading || history.more) ? (
          <Button
            label={history.loading ? '正在查找…' : '加载更早的记录'}
            disabled={busy || history.loading}
            onPress={history.next}
          />
        ) : undefined
      }
      renderItem={({ item }) =>
        'done' in item ? (
          <View style={ui.card}>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: item.done, disabled: busy }}
              style={ui.row}
              disabled={busy}
              onPress={() =>
                perform(async () => {
                  await client.toggle(item.id, !item.done)
                  if (item.remind_at && !item.done)
                    await reminders
                      ?.cancel(item.run)
                      .catch(() =>
                        setLocal((old) => ({ ...old, warning: '未能取消本机通知，请刷新重试。' })),
                      )
                })
              }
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
            {item.source && <Text style={ui.muted}>来自 {item.source.label}</Text>}
            {details(item.run)}
          </View>
        ) : (
          <Note
            run={item}
            disabled={busy}
            playing={playing === item.id}
            play={() => play(item.id)}
            details={item.proposal === 'confirmed' ? details(item.id) : undefined}
            decide={(action) =>
              perform(async () => {
                const decision = action === 'apple' ? 'confirm' : action
                await client.decide(
                  item.id,
                  decision,
                  decision === 'confirm' && !item.verified ? { verify: true } : undefined,
                )
                if (action === 'apple') return saveApple(item.id, !!item.result?.proposal?.calendar)
                if (action === 'confirm' && item.result?.proposal?.remindAt)
                  await enableReminder(item.id)
              })
            }
          />
        )
      }
    />
  )
}
