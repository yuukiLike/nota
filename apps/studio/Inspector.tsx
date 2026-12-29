import type { Ref } from 'react'
import { Check, ChevronRight, RotateCcw, SlidersHorizontal, Trash2, X } from 'lucide-react'
import { catalog, noteTools, wordTools, type Capability, type Profile } from '@nota/agent/catalog'
import { Tile } from './Tile.tsx'

export function ToolInfo({ item }: { item: Capability }) {
  return (
    <div className="stack st-tool-info">
      <div className="row">
        <Tile kind={item.id} />
        <div>
          <h3>{item.label}</h3>
          <code>{item.id}</code>
        </div>
      </div>
      <p className="sub">{item.description}</p>
      <h3>输入参数</h3>
      {Object.entries(item.properties).map(([key, s]) => (
        <div className="st-param" key={key}>
          <code>{key}</code>
          <small>{s.items ? s.items.type + '[]' : s.type} · 必填</small>
          <p>{s.description}</p>
        </div>
      ))}
      <p className="sub">
        {item.id === 'set_reminder'
          ? '按上海时间保存。确认后，在已配对的 iPhone 上打开 Nota 同步并允许通知。'
          : item.id === 'create_calendar_event'
            ? '按上海时间核对一次日程，未指定结束时间时默认一小时。本人确认后，可在支持的设备上写入个人日历。'
            : item.access === 'read'
              ? '只读 · 查询范围由服务端限定。'
              : '提议 · 需要本人确认才会生效。'}
      </p>
    </div>
  )
}

type PanelProps = {
  ref: Ref<HTMLElement>
  agent: Profile
  active: boolean
  model: string
  initial?: Profile
  tool?: string
  edit: (next: Profile) => void
  inspect: (id?: string) => void
  activate: () => void
  remove: () => void
}
export default function Inspector({
  ref,
  agent,
  active,
  model,
  initial,
  tool,
  edit,
  inspect,
  activate,
  remove,
}: PanelProps) {
  const words = agent.id === 'vocabulary'
  const available = words ? wordTools : noteTools
  const capability = catalog.find((t) => t.id === tool)
  const toggle = (id: string) =>
    edit({
      ...agent,
      tools: agent.tools.includes(id) ? agent.tools.filter((t) => t !== id) : [...agent.tools, id],
    })
  return (
    <aside ref={ref} className="st-panel">
      <div className="row st-panel-title">
        <SlidersHorizontal />
        {capability ? '工具详情' : 'Agent 配置'}
        {capability ? (
          <button className="icon" aria-label="返回配置" onClick={() => inspect()}>
            <X />
          </button>
        ) : initial ? (
          <button
            className="icon"
            title="恢复默认配置"
            onClick={() => {
              if (confirm('将这个 Agent 恢复为默认配置？保存后生效。')) edit(initial)
            }}
          >
            <RotateCcw />
          </button>
        ) : (
          <button className="icon bad" title="删除 Agent" onClick={remove}>
            <Trash2 />
          </button>
        )}
      </div>
      {capability ? (
        <div className="st-form">
          <ToolInfo item={capability} />
          <button
            className="secondary"
            onClick={() => {
              toggle(capability.id)
              inspect()
            }}
          >
            {agent.tools.includes(capability.id) ? '解除当前绑定' : '授权当前助手'}
          </button>
        </div>
      ) : (
        <div className="st-form">
          <label>
            名称
            <input
              value={agent.name}
              maxLength={30}
              onChange={(e) => edit({ ...agent, name: e.target.value })}
            />
          </label>
          <div className="st-tool-label">
            工具权限{' '}
            <small>
              {agent.tools.length} / {available.length}
            </small>
          </div>
          <div className="st-bindings">
            {available.map((t) => {
              const bound = agent.tools.includes(t.id)
              return (
                <div key={t.id} className="row">
                  <Tile kind={t.id} small />
                  <button onClick={() => inspect(t.id)}>
                    {t.label}
                    <ChevronRight />
                  </button>
                  <button
                    role="switch"
                    aria-checked={bound}
                    aria-label={t.label + '权限'}
                    onClick={() => toggle(t.id)}
                  >
                    <i />
                  </button>
                </div>
              )
            })}
          </div>
          {words && !agent.tools.includes('search_vocabulary') && (
            <p className="sub">已暂停校对和候选提取。</p>
          )}
          {words ? (
            <>
              <div className="row spread st-role">
                <span>本机规则</span>
                <a className="good row" href="#vocabulary">
                  查看候选 <ChevronRight />
                </a>
              </div>
              <div className="st-policy">
                <b>提取规则</b>
                <p>{agent.prompt}</p>
              </div>
            </>
          ) : (
            <>
              <div className="row spread st-role">
                {active ? (
                  <span className="row good">
                    <Check />
                    默认处理新便签
                  </span>
                ) : (
                  <button className="good" onClick={activate}>
                    设为默认 Agent
                  </button>
                )}
                <small>{model}</small>
              </div>
              <label>
                系统指令
                <textarea
                  rows={6}
                  maxLength={6000}
                  value={agent.prompt}
                  onChange={(e) => edit({ ...agent, prompt: e.target.value })}
                />
              </label>
              {model === '离线规则' && <small className="st-hint">系统指令仅在真实模型下生效。</small>}
              <label className="st-rounds">
                调用上限
                <select
                  value={agent.rounds}
                  onChange={(e) => edit({ ...agent, rounds: Number(e.target.value) })}
                >
                  {[1, 2, 3].map((r) => (
                    <option key={r} value={r}>
                      {r} 轮
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
        </div>
      )}
    </aside>
  )
}
