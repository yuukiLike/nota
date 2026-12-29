import { useEffect, useRef, useState } from 'react'
import { AudioLines, ChevronRight, Cpu, Mic, Smartphone, Square, Trash2, Upload } from 'lucide-react'
import { message, Modal, request, time } from '@nota/ui'
import { normalize } from '@nota/ui/audio'
import type { Board, State } from '@nota/client'
import { useRecorder } from './useRecorder.ts'

type Kind = 'mobile' | 'atom'
type Pin = { kind: Kind; expires: string; code: string }
type Device = {
  id: string
  kind: Kind
  label: string
  board: Board['board'] | null
  version: string | null
  last_seen: string | null
  first_activated_at: string | null
  expires: string
}
type Inventory = {
  pending: Omit<Pin, 'code'>[]
  devices: Device[]
}
type Firmware = {
  status: 'unconfigured' | 'current' | 'available' | 'incompatible'
  version?: string
  from?: string
}
export type Voice = { enabled: boolean; enrolled: boolean }
const describe = { mobile: '手机', atom: 'ATOM' }
const forOwner = (owner: string) => ({ 'X-Nota-Account': encodeURIComponent(owner) })

export function CompareVoice({ owner, runId }: { owner: string; runId: string }) {
  const [result, setResult] = useState('')
  const [busy, setBusy] = useState(false)
  async function compare() {
    setBusy(true)
    try {
      const { similar } = await request<{ similar: boolean }>(
        'voice/compare',
        { runId, consent: true },
        { headers: forOwner(owner) },
      )
      setResult(similar ? '音色相似，仍需本人核对' : '音色差异较大，请回听核对')
    } catch (e) {
      setResult(message(e))
    } finally {
      setBusy(false)
    }
  }
  return result ? (
    <small role="status">{result}</small>
  ) : (
    <button className="soft" disabled={busy} onClick={compare}>
      <AudioLines />
      {busy ? '本机比对中…' : '比对我的声纹'}
    </button>
  )
}

function VoicePanel({
  owner,
  voice,
  change,
}: {
  owner: string
  voice: Voice
  change: (v: Voice) => void
}) {
  const [clip, setClip] = useState('')
  const [busy, setBusy] = useState(false)
  const [consent, setConsent] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const headers = forOwner(owner)
  async function run(action: () => Promise<void>) {
    setBusy(true)
    setNotice('')
    setError('')
    try {
      await action()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  function load(blob: Blob) {
    return run(async () => {
      setClip(await normalize(blob))
    })
  }
  const { record, elapsed, pending, recording } = useRecorder(load, setError)
  const locked = busy || pending || recording
  function submit() {
    return run(async () => {
      if (!consent || !clip) return
      if (voice.enrolled) {
        const { similar } = await request<{ similar: boolean }>(
          'voice/compare',
          { wav: clip, consent },
          { headers },
        )
        setNotice(similar ? '两段音色相似。结果仅供参考。' : '两段音色差异较大。请换到安静处再试。')
      } else {
        await request('voice/enroll', { wav: clip, consent }, { headers })
        change({ ...voice, enrolled: true })
        setNotice('已登记。换一句话试试比对，也可以在核对录音时使用。')
      }
      setClip('')
      setConsent(false)
    })
  }
  return (
    <section className="stack setup-part">
      <div className="row spread">
        <h3 className="row">
          <AudioLines />
          本机声纹
        </h3>
        <span className={'tag ' + (voice.enrolled ? 'ok' : '')}>
          {voice.enrolled ? '已登记' : voice.enabled ? '可选' : '未启用'}
        </span>
      </div>
      <p className="sub">仅比对你主动选择的录音。结果可能误判，不能用于登录或代替确认。</p>
      {voice.enabled ? (
        <>
          <p className="sub">
            在安静处说一句 3 至 8
            秒的话。这里只加密保存声纹特征，登记和试比对的录音不会写入便签或发给模型。
          </p>
          <label className="sub">
            <input
              type="checkbox"
              disabled={locked}
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />
            {voice.enrolled ? '使用我的录音进行本次比对' : '我同意用本人的录音在本机提取并保存声纹'}
          </label>
          {consent && (
            <div className="stack">
              {!clip ? (
                <div className="row wrap">
                  <button
                    className={'record ' + (recording ? 'on' : '')}
                    disabled={busy || pending}
                    onClick={record}
                  >
                    {recording ? (
                      <>
                        <Square />
                        停止 {elapsed}s
                      </>
                    ) : (
                      <>
                        <Mic />
                        录制一句话
                      </>
                    )}
                  </button>
                  <button className="soft" onClick={() => input.current?.click()} disabled={locked}>
                    <Upload />
                    导入我的录音
                  </button>
                  <input
                    type="file"
                    hidden
                    ref={input}
                    accept="audio/*"
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      if (file) void load(file)
                      e.target.value = ''
                    }}
                  />
                </div>
              ) : (
                <>
                  <audio controls src={'data:audio/wav;base64,' + clip} />
                  <div className="row">
                    <button className="primary" onClick={submit} disabled={locked}>
                      {busy ? '处理中…' : voice.enrolled ? '开始比对' : '确认登记'}
                    </button>
                    <button className="soft" disabled={locked} onClick={() => setClip('')}>
                      丢弃录音
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </>
      ) : (
        <p className="sub">
          用 <code>pnpm setup:local</code> 创建独立账号，运行 <code>pnpm voice:setup</code> 后在
          .env.local 设置 <code>NOTA_VOICE=1</code>，重启并登录。
        </p>
      )}
      {notice && (
        <p className="good sub" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {voice.enrolled && (
        <button
          className="soft bad unplug"
          disabled={locked}
          onClick={() => {
            if (!window.confirm('删除声纹特征并撤回同意？已提交的便签录音会保留。')) return
            void run(async () => {
              await request('voice', undefined, { method: 'DELETE', headers })
              setClip('')
              setConsent(false)
              change({ ...voice, enrolled: false })
              setNotice('声纹已删除。')
            })
          }}
        >
          <Trash2 />
          删除声纹
        </button>
      )}
    </section>
  )
}

function DeviceRow({
  device,
  owner,
  label,
  busy,
  act,
}: {
  device: Device
  owner: string
  label: string
  busy: boolean
  act: (task: () => Promise<void>, success: string) => Promise<void>
}) {
  const [name, setName] = useState<string>()
  const [checking, setChecking] = useState(false)
  const [check, setCheck] = useState<{ version: string | null; text: string; failed?: boolean }>()
  const trimmed = name?.trim() ?? ''
  const invalid = !trimmed || trimmed.length > 40 || /\p{C}/u.test(trimmed)
  const path = 'devices/' + device.id
  const headers = forOwner(owner)
  const expired = Date.parse(device.expires) <= Date.now()
  const atom = device.kind === 'atom'
  const model = device.board
    ? { atoms3: 'AtomS3', atoms3r: 'AtomS3R' }[device.board]
    : describe[device.kind]

  async function checkFirmware() {
    setChecking(true)
    setCheck(undefined)
    try {
      const { status, version, from } = await request<Firmware>(path + '/firmware', undefined, {
        headers,
      })
      const text = {
        unconfigured: '尚未配置在线固件源或验签公钥。',
        current: '当前固件 ' + device.version + ' 已是最新签名版本。',
        available: '可更新至 ' + version + '，签名已验证。请停止桥接，再通过 USB 预检并确认写入。',
        incompatible: '在线版本 ' + version + ' 仅支持从 ' + from + ' 升级，与当前固件不兼容。',
      }[status]
      setCheck({ version: device.version, text })
    } catch (e) {
      setCheck({ version: device.version, text: message(e), failed: true })
    } finally {
      setChecking(false)
    }
  }
  return (
    <article aria-label={label} className="device">
      <div className="row">
        {atom ? <Cpu /> : <Smartphone />}
        <strong>{label}</strong>
      </div>
      <p className="sub">
        {model}
        {atom && (device.version === '0.0.0' ? ' · 虚拟设备' : ' · 固件 ' + (device.version || '未知'))}
        {device.first_activated_at &&
          ' · 首次激活 ' + new Date(device.first_activated_at).toLocaleDateString('zh-CN')}
      </p>
      <p className="small">
        {device.last_seen ? '最近连接 ' + time(device.last_seen) : '暂无连接记录'}
        {expired ? ' · 已过期，需重新配对' : ' · ' + time(device.expires) + ' 到期'}
      </p>
      {name !== undefined ? (
        <form
          className="row wrap"
          onSubmit={(e) => {
            e.preventDefault()
            if (invalid || busy) return
            void act(async () => {
              await request(path, { label: trimmed }, { method: 'PATCH', headers })
              setName(undefined)
            }, '设备名称已保存。')
          }}
        >
          <input
            aria-label="设备名称"
            autoFocus
            required
            maxLength={40}
            disabled={busy}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                setName(undefined)
              }
            }}
          />
          <button className="primary" disabled={busy || invalid}>
            保存
          </button>
          <button type="button" className="soft" disabled={busy} onClick={() => setName(undefined)}>
            取消
          </button>
          {invalid && <small role="alert">请输入 1 至 40 个字符，不能包含控制字符。</small>}
        </form>
      ) : (
        <div className="row wrap">
          <button className="soft" disabled={busy} onClick={() => setName(device.label)}>
            重命名
          </button>
          {atom && (
            <button className="soft" disabled={busy || checking} onClick={checkFirmware}>
              {checking ? '检查中…' : '检查固件更新'}
            </button>
          )}
          <button
            className="soft bad unplug"
            disabled={busy}
            onClick={() => {
              if (!window.confirm('解除「' + label + '」的连接？只影响这台设备，对话和待办会保留。'))
                return
              void act(async () => {
                await request(path, undefined, { method: 'DELETE', headers })
              }, '已解除连接。')
            }}
          >
            解除连接
          </button>
        </div>
      )}
      {check && check.version === device.version && (
        <p className={check.failed ? 'error' : 'sub'} role={check.failed ? 'alert' : 'status'}>
          {check.text}
        </p>
      )}
    </article>
  )
}

type Props = {
  account: State
  refresh: () => void
  demo: boolean
  mobileUrl?: string
  close: () => void
  updateVoice: (v: Voice) => void
}
export default function Devices({ account, refresh, demo, mobileUrl, close, updateVoice }: Props) {
  const { owner } = account
  const [data, setData] = useState<Inventory>()
  const [voice, setVoice] = useState<Voice>()
  const [pin, setPin] = useState<Pin>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [loadError, setLoadError] = useState('')
  const headers = forOwner(owner)
  useEffect(() => {
    request<Voice>('voice', undefined, { headers })
      .then(setVoice)
      .catch((e) => setError(message(e)))
  }, [])
  useEffect(() => {
    if (busy) return
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function reload() {
      try {
        const value = await request<Inventory>('devices', undefined, { headers, signal: abort.signal })
        if (abort.signal.aborted) return
        setData(value)
        setLoadError('')
        if (
          pin &&
          !value.pending.some((item) => item.kind === pin.kind && item.expires === pin.expires)
        ) {
          setPin(undefined)
          const paired = value.devices.some(
            (d) =>
              d.kind === pin.kind &&
              !data?.devices.some((before) => before.id === d.id && before.expires === d.expires),
          )
          setNotice(
            paired
              ? describe[pin.kind] + ' 已连接，请核对下方设备列表。'
              : '配对码已失效，请核对下方设备列表。',
          )
          return
        }
      } catch (e) {
        if (abort.signal.aborted) return
        setLoadError(message(e))
      }
      if (pin) timer = setTimeout(reload, 2500)
    }
    void reload()
    return () => {
      abort.abort()
      clearTimeout(timer)
    }
  }, [account, pin, busy])
  async function act(fn: () => Promise<void>, success = '') {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await fn()
      setNotice(success)
      refresh()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  const issue = (kind: Kind) =>
    act(async () => {
      const code = await request<Pin>('devices/code', { kind }, { headers })
      setPin({ ...code, kind })
    })
  const cancel = (kind: Kind) =>
    act(async () => {
      await request('devices/code/' + kind, undefined, { method: 'DELETE', headers })
      if (pin?.kind === kind) setPin(undefined)
    })
  return (
    <Modal title="设备与声纹" close={close}>
      <div className="stack setup">
        <div>
          <h3>连接到 {owner}</h3>
          <p className="sub">同一账号可连接多台 ATOM 和手机，共用对话、待办和每日额度。</p>
          <p className="sub">
            {demo
              ? '体验账号没有密码，仅用样本试用。请用 pnpm setup:local 创建私人账号。'
              : '请只在自己的设备输入配对码。连接有效期 30 天，可随时解除。'}
          </p>
        </div>
        <div className="setup-choices">
          {(['atom', 'mobile'] as const).map((kind) => (
            <button key={kind} className="example-choice" onClick={() => issue(kind)} disabled={busy}>
              {kind === 'atom' ? <Cpu /> : <Smartphone />}
              <span>
                <strong>连接{kind === 'atom' ? ' ATOM' : '手机'}</strong>
                <small>{kind === 'atom' ? '仅提交录音便签' : '读写便签与待办'}</small>
              </span>
              <ChevronRight />
            </button>
          ))}
        </div>
        {pin && (
          <section className="pin-box stack" aria-live="polite">
            <div className="row spread">
              <h3>{describe[pin.kind]} 配对码</h3>
              <button disabled={busy} className="soft" onClick={() => cancel(pin.kind)}>
                取消配对
              </button>
            </div>
            <div className="pair-code">{pin.code.match(/.{4}/g)?.join(' ')}</div>
            <small>仅限一次 · {time(pin.expires)} 前有效 · 请保持登录</small>
            {pin.kind === 'atom' ? (
              <ol className="sub">
                <li>
                  将装有 Nota 固件的 AtomS3 或 AtomS3R 用 USB 连接 Mac，运行 <code>pnpm bridge</code>。
                </li>
                <li>核对屏幕标识末六位，在终端输入上面的配对码。</li>
                <li>显示 Ready 后，按住屏幕对着电脑说话。松开后在终端确认，回到这里核对原话。</li>
              </ol>
            ) : (
              <ol className="sub">
                <li>
                  运行 <code>pnpm mobile</code>，打开手机应用。
                </li>
                <li>
                  填入 <code>{mobileUrl || location.origin}</code> 和配对码。
                  {!mobileUrl &&
                    '本机地址仅适用于 iOS 模拟器或经 USB 端口转发的 Android。真机无线连接需配置 HTTPS。'}
                </li>
                <li>核对账号后，试用录音样本并提交。</li>
              </ol>
            )}
          </section>
        )}
        {data?.pending
          .filter((item) => item.kind !== pin?.kind)
          .map((item) => (
            <div className="row spread" key={item.kind}>
              <small>{describe[item.kind]} 有待使用的配对码</small>
              <button className="soft" onClick={() => cancel(item.kind)} disabled={busy}>
                作废旧码
              </button>
            </div>
          ))}
        {(error || loadError) && (
          <p className="error" role="alert">
            {error || loadError}
          </p>
        )}
        {notice && (
          <p role="status" className="sub good">
            {notice}
          </p>
        )}
        {!pin && (
          <details>
            <summary>首次使用与固件升级</summary>
            <ol className="sub">
              <li>
                还没接硬件？运行 <code>pnpm bridge --sample</code>，点「连接 ATOM」按提示试用合成录音。
              </li>
              <li>
                实机先用 <code>pnpm bridge --list</code> 找到串口，按工程内 <code>docs/atoms.md</code>{' '}
                安装固件。标准机型由电脑麦克风录音。
              </li>
              <li>
                页面只检查签名版本。升级前停止桥接，用 <code>pnpm firmware info 串口</code> 核对版本。
                在线升级用 <code>pnpm firmware update 板型 串口</code> 预检，写入需另行确认。
              </li>
            </ol>
          </details>
        )}
        {!!data?.devices.length && (
          <section className="stack setup-part">
            <h3>已配对 · {data.devices.length}</h3>
            {data.devices.map((d) => (
              <DeviceRow
                key={d.id}
                device={d}
                owner={owner}
                label={account.sources.find((s) => s.id === d.id)?.label ?? d.label}
                busy={busy}
                act={act}
              />
            ))}
          </section>
        )}
        {voice && (
          <VoicePanel
            owner={owner}
            voice={voice}
            change={(v) => {
              setVoice(v)
              updateVoice(v)
            }}
          />
        )}
      </div>
    </Modal>
  )
}
