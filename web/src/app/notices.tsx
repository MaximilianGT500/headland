import { X } from 'lucide-react'
import { useState } from 'react'
import type { Session } from '@shared/types.ts'
import { useApi } from '../lib/api.ts'
import { t } from '../lib/i18n.ts'
import { Button } from '../ui/controls.tsx'
import { Notice, Notices } from '../ui/layout.tsx'

const STORE = 'headland.gelesen'

function readBefore(): string[] {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? '[]') as string[]
  } catch {
    return []
  }
}

export function NoticeBar() {
  const notices = useApi<Session>('session').data?.notices ?? []
  const [gone, setGone] = useState(readBefore)
  const shown = notices.filter(({ id }) => !gone.includes(id))
  if (shown.length === 0) return null
  const dismiss = (id: string) => {
    const next = [...gone, id].slice(-50)
    setGone(next)
    try {
      localStorage.setItem(STORE, JSON.stringify(next))
    } catch {
      return
    }
  }
  return (
    <div className="pt-6">
      <Notices>
        {shown.map(({ id, tone, title, text }) => (
          <Notice
            key={id}
            tone={tone}
            title={title}
            action={<Button look="quiet" aria-label={t`Hinweis ausblenden`} icon={<X size={14} />} onClick={() => dismiss(id)} />}
          >
            {text && <span className="whitespace-pre-line">{text}</span>}
          </Notice>
        ))}
      </Notices>
    </div>
  )
}
