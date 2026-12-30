import type { GateState } from '@shared/gate.ts'
import type { Meeting } from '@shared/meeting.ts'
import { SOFTWARE_INFO } from '@shared/software.ts'
import type { ServerDetail } from '@shared/types.ts'
import { AtTheDoor, DoorNotice, GateLog, GuestList, RulesForm } from '../app/gate.tsx'
import { KeyList } from '../app/gatekeys.tsx'
import { ServerPage } from '../app/server.tsx'
import { send, useApi, useSend } from '../lib/api.ts'
import { count } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { useFilters } from '../lib/search.ts'
import { Switch } from '../ui/controls.tsx'
import { Empty, Loaded, Notices, Tabs } from '../ui/layout.tsx'
import { complain, notify } from '../ui/overlay.tsx'

type View = 'liste' | 'schluessel' | 'regeln' | 'verlauf'

function Turn({ server }: { server: ServerDetail }) {
  const area = `servers/${server.id}/gate`
  const gate = useApi<GateState>(area).data
  const turn = useSend((on: boolean) => send('PUT', `servers/${server.id}/whitelist`, { on }), [area, `servers/${server.id}/players`])
  if (!gate) return null
  const { guests, rules } = gate
  return (
    <span className="flex items-center gap-4 text-sm text-soft">
      <span className="num">
        {rules.places > 0 ? t`${count(guests.length)} von ${count(rules.places)} Plätzen` : t`${count(guests.length)} auf der Liste`}
      </span>
      <Switch
        label={t`Whitelist`}
        checked={gate.on}
        onChange={(on) =>
          turn.mutate(on, {
            onSuccess: () => notify(on ? t`Whitelist eingeschaltet` : t`Whitelist ausgeschaltet`),
            onError: complain,
          })
        }
      />
    </span>
  )
}

function Gate({ server }: { server: ServerDetail }) {
  const [search, setFilters] = useFilters()
  const gate = useApi<GateState>(`servers/${server.id}/gate`)
  const requests = useApi<Meeting>(`servers/${server.id}/meeting`).data?.requests.filter(({ state }) => state === 'open').length ?? 0
  const view = (search.view ?? 'liste') as View
  const waiting = gate.data ? requests + gate.data.knocks.filter(({ quiet }) => !quiet).length + gate.data.waiting.length : 0
  return (
    <>
      <Tabs
        value={view}
        onChange={(next) => setFilters({ view: next === 'liste' ? '' : next, q: '', status: '' })}
        tabs={[
          { value: 'liste', label: t`Liste`, ...(waiting > 0 ? { count: waiting } : {}) },
          { value: 'schluessel', label: t`Schlüssel¦mehrere` },
          { value: 'regeln', label: t`Regeln` },
          { value: 'verlauf', label: t`Verlauf` },
        ]}
      />
      <div className="pt-6">
        {view === 'schluessel' ? (
          <KeyList server={server} />
        ) : (
          <Loaded query={gate}>
            {(data) =>
              view === 'regeln' ? (
                <RulesForm server={server} gate={data} />
              ) : view === 'verlauf' ? (
                <GateLog gate={data} />
              ) : (
                <>
                  <Notices>
                    <DoorNotice server={server} gate={data} />
                  </Notices>
                  <AtTheDoor server={server} gate={data} />
                  <div className="pt-6 first:pt-0">
                    <GuestList server={server} gate={data} />
                  </div>
                </>
              )
            }
          </Loaded>
        )}
      </div>
    </>
  )
}

export function GatePage() {
  return (
    <ServerPage title={t`Whitelist`} area="players" actions={(server) => !SOFTWARE_INFO[server.software].proxy && <Turn server={server} />}>
      {(server) =>
        SOFTWARE_INFO[server.software].proxy ? (
          <Empty title={t`Ein Proxy hat keine Whitelist`}>{t`Stell sie bei den Servern dahinter ein.`}</Empty>
        ) : (
          <Gate server={server} />
        )
      }
    </ServerPage>
  )
}
