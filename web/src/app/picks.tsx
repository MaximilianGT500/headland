import type { NotifyEvent, Server } from '@shared/types.ts'
import { useApi } from '../lib/api.ts'
import { t } from '../lib/i18n.ts'
import { NOTICES } from '../lib/words.ts'
import { Checkbox } from '../ui/controls.tsx'

export function EventPicks({
  only,
  chosen,
  onChange,
  problem,
}: {
  only?: NotifyEvent[]
  chosen: NotifyEvent[]
  onChange: (events: NotifyEvent[]) => void
  problem?: string | null | undefined
}) {
  return (
    <div className="grid gap-2 text-sm">
      <span className="font-medium">{t`Ereignisse`}</span>
      <div className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
        {NOTICES.filter(({ value }) => only?.includes(value) ?? true).map(({ value: event, label }) => (
          <span key={event} className="flex items-center gap-2.5">
            <Checkbox
              label={label}
              checked={chosen.includes(event)}
              onChange={(on) => onChange(on ? [...chosen, event] : chosen.filter((entry) => entry !== event))}
            />
            {label}
          </span>
        ))}
      </div>
      {problem && <p className="text-xs text-fail">{problem}</p>}
    </div>
  )
}

export function ServerPicks({ chosen, onChange, all }: { chosen: string[]; onChange: (servers: string[]) => void; all: string }) {
  const servers = useApi<Server[]>('servers')
  return (
    <div className="grid gap-2 text-sm">
      <span className="font-medium">{t`Server¦mehrere`}</span>
      <div className="flex flex-wrap gap-x-6 gap-y-2.5">
        {(servers.data ?? []).map(({ id, name }) => (
          <span key={id} className="flex items-center gap-2.5">
            <Checkbox
              label={name}
              checked={chosen.includes(id)}
              onChange={(on) => onChange(on ? [...chosen, id] : chosen.filter((entry) => entry !== id))}
            />
            {name}
          </span>
        ))}
      </div>
      {chosen.length === 0 && <span className="text-xs text-faint">{all}</span>}
    </div>
  )
}
