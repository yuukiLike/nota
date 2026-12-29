import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { BookOpenText, Check, Copy, Download, Expand, X } from 'lucide-react'
import { source } from 'nota:original'
import { chapterAt, chapters } from './chapters.ts'
import type { Range } from './trace.ts'

const lines = source.trimEnd().split('\n')
const keywords = new Set(
  'await const export import from type return let function async if throw class extends new continue try catch for of'.split(
    ' ',
  ),
)
const builtins = new Set('number string unknown null boolean undefined true false'.split(' '))

// The snapshot uses just single-quoted strings and line comments. Keep whitespace
// and actual tokens as text so selection, copying and line numbers stay faithful.
function colorize(line: string) {
  return Array.from(line.matchAll(/\/\/.*|'[^']*'|[\w$]+|=>|./g), ([word], i) => {
    const color = word.startsWith('//')
      ? 'comment'
      : word.startsWith("'")
        ? 'string'
        : keywords.has(word) || word === '=>'
          ? 'keyword'
          : builtins.has(word) || /^\d/.test(word)
            ? 'literal'
            : /^[A-Z]/.test(word)
              ? 'type'
              : [
                    'ask',
                    'search',
                    'runAgent',
                    'safeParse',
                    'push',
                    'parse',
                    'map',
                    'trim',
                    'set',
                    'has',
                    'stringify',
                  ].includes(word)
                ? 'fn'
                : ''
    return color ? (
      <span key={i} className={color}>
        {word}
      </span>
    ) : (
      word
    )
  })
}
const rendered = lines.map(colorize)
const download = 'data:text/plain;charset=utf-8,' + encodeURIComponent(source)

export function Modal({
  label,
  close,
  wide,
  children,
}: {
  label: string
  close: () => void
  wide?: boolean
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const d = dialog.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      className={wide ? 'wide' : ''}
      ref={dialog}
      aria-label={label}
      onCancel={close}
      onClick={(e) => {
        if (e.target === dialog.current) close()
      }}
    >
      <div className="dialog-content">
        <div className="dialog-title">
          <h2>{label}</h2>
          <button className="icon" aria-label="关闭" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

export function Source({
  range,
  read,
  expanded = false,
  follow = 0,
}: {
  range: Range
  read: (line: number) => void
  expanded?: boolean
  follow?: number
}) {
  const [from, to] = range
  const area = useRef<HTMLDivElement>(null)
  const [copy, setCopy] = useState('')
  useLayoutEffect(() => {
    const container = area.current!
    const reveal = () => {
      const first = container.children[from - 1] as HTMLElement
      const last = container.children[to - 1] as HTMLElement
      const space = container.clientHeight - (last.offsetTop + last.offsetHeight - first.offsetTop)
      // When space permits, begin the first step with the runAgent signature.
      const start = (container.children[53] as HTMLElement).offsetTop - 4
      container.scrollTop =
        from === 61 && first.offsetTop - start <= space
          ? start
          : first.offsetTop - Math.max(12, space * 0.46)
    }
    reveal()
    const resize = new ResizeObserver(reveal)
    resize.observe(container)
    return () => resize.disconnect()
  }, [from, to, follow])

  async function copyFile() {
    try {
      await navigator.clipboard.writeText(source)
      setCopy('已复制 119 行')
    } catch {
      setCopy('请手动选择代码复制')
    }
    setTimeout(() => setCopy(''), 2200)
  }

  return (
    <section className="source" aria-label="119 行原始代码">
      <div className="filebar">
        <b className="ts">TS</b>
        <strong>index.ts</strong>
        <span className="line-count">119 行</span>
        <div className="spacer" />
        {expanded ? (
          <a className="tool" href={download} download="index.ts" title="下载原始入口文件">
            <Download />
            下载
          </a>
        ) : (
          <button className="tool" onClick={() => read(from)}>
            <BookOpenText />
            源码导读
          </button>
        )}
        <span className="vline" />
        <button className="icon" aria-label="复制全部代码" title="复制全部代码" onClick={copyFile}>
          {copy ? <Check /> : <Copy />}
        </button>
        {!expanded && (
          <button
            className="icon"
            title="展开阅读 119 行"
            aria-label="展开阅读 119 行"
            onClick={() => read(1)}
          >
            <Expand />
          </button>
        )}
        {copy && (
          <span className="copy-state" role="status">
            {copy}
          </span>
        )}
      </div>
      <div
        className="code-body"
        ref={area}
        tabIndex={0}
        role="region"
        aria-label="可滚动源码，点行号查看导读"
      >
        {rendered.map((line, i) => {
          const n = i + 1
          const hot = n >= from && n <= to
          return (
            <div className={'code-line' + (hot ? ' hot' : '')} key={n}>
              <button
                className="number"
                title={'解读第 ' + n + ' 行'}
                tabIndex={-1}
                onClick={() => read(n)}
              >
                {n}
              </button>
              <code>{line}</code>
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function Reader({ initial, close }: { initial: number; close: () => void }) {
  const [index, select] = useState(chapterAt(initial))
  const selected = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    selected.current?.scrollIntoView({ block: 'nearest' })
    history.replaceState(null, '', '#L' + chapters[index][0])
  }, [index])
  const [from, title, description] = chapters[index]
  const end = (chapters[index + 1]?.[0] ?? lines.length + 1) - 1
  return (
    <Modal label="源码导读" close={close} wide>
      <div className="reader">
        <div className="reading">
          <div className="lesson">
            <small>
              第 {from}–{end} 行
            </small>
            <h3>{title}</h3>
            <p>{description}</p>
          </div>
          <div className="outline">
            {chapters.map(([start, title], i) => (
              <button
                key={start}
                ref={i === index ? selected : undefined}
                aria-current={i === index}
                onClick={() => select(i)}
              >
                <small>{start}</small>
                {title}
              </button>
            ))}
          </div>
          <select
            aria-label="选择代码章节"
            value={index}
            onChange={(e) => select(Number(e.target.value))}
          >
            {chapters.map(([start, t], i) => (
              <option value={i} key={start}>
                {start} · {t}
              </option>
            ))}
          </select>
        </div>
        <Source range={[from, end]} expanded read={(line) => select(chapterAt(line))} />
      </div>
    </Modal>
  )
}
