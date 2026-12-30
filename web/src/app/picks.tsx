import { NOTIFY_GROUPS, type NotifyEvent, type Server } from '@shared/types.ts'
import { useApi } from '../lib/api.ts'
import { say, t } from '../lib/i18n.ts'
import { NOTICE } from '../lib/words.ts'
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
    <div className="grid gap-3 text-sm">
      <span className="font-medium">{t`Ereignisse`}</span>
      <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
        {NOTIFY_GROUPS.map(({ title, events }) => {
          const shown = events.filter((event) => only?.includes(event) ?? true)
          return (
            shown.length > 0 && (
              <div key={shown[0]} role="group" aria-label={say(title)} className="grid content-start gap-2.5">
                <span className="text-xs text-faint">{say(title)}</span>
                {shown.map((event) => (
                  <span key={event} className="flex items-start gap-2.5">
                    <span className="pt-0.5">
                      <Checkbox
                        label={NOTICE[event]}
                        checked={chosen.includes(event)}
                        onChange={(on) => onChange(on ? [...chosen, event] : chosen.filter((entry) => entry !== event))}
                      />
                    </span>
                    {NOTICE[event]}
                  </span>
                ))}
              </div>
            )
          )
        })}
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
