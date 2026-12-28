import React, { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

export function Brand({ lab = false }: { lab?: boolean }) {
  return (
    <a className="brand" href="/">
      <img src="/icon.svg" alt="" width="33" height="33" />
      Nota{lab && <b>Lab</b>}
    </a>
  )
}
export function Modal({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={close}
      aria-label={title}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="modal-content">
        <div className="row spread">
          <h2>{title}</h2>
          <button aria-label="关闭" className="icon" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export class Failure extends Error {
  status: number
  constructor(text: string, status: number) {
    super(text)
    this.status = status
  }
}
export async function request<T = any>(
  path: string,
  body?: object,
  options: RequestInit = {},
): Promise<T> {
  let res: Response
  try {
    res = await fetch('/api/' + path, {
      method: body ? 'POST' : 'GET',
      body: JSON.stringify(body),
      ...options,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
    })
  } catch {
    throw new Failure('连接中断，请重试', 0)
  }
  const json = await res.json()
  if (!res.ok) throw new Failure(json.error || '操作失败', res.status)
  return json
}
export const message = (error: unknown) => (error instanceof Error ? error.message : '操作未完成')
export function time(date: string) {
  return new Date(date).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}
