import { AREA_IDS, LEVEL_AREAS, type Access as Seen, type Area, type Quota, type Role } from '@shared/rights.ts'
import type { Grant, Level, Server } from '@shared/types.ts'
import { useApi } from '../lib/api.ts'
import { gigabytes } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { AREA, STAGES } from '../lib/words.ts'
import { Checkbox, Select, Switch } from '../ui/controls.tsx'
import { useMe } from './session.tsx'

export interface Rights {
  admin: boolean
  role: string | null
  quota: Quota | null
  servers: Grant[]
}

export const NO_RIGHTS: Rights = { admin: false, role: null, quota: null, servers: [] }

const LEVELS: { value: Level | ''; label: string }[] = [
  { value: '', label: t`Kein Zugriff` },
  ...STAGES.map(({ value, label }) => ({ value, label })),
]
const NO_ROLE = 'keine'

function AreaPicks({ name, grant, onChange }: { name: string; grant: Grant; onChange: (areas: Area[]) => void }) {
  return (
    <details className="group mt-2" open={grant.areas.length > 0}>
      <summary className="w-fit rounded-sm text-xs text-soft underline underline-offset-4 hover:text-ink">
        {grant.areas.length > 0 ? t`Dazu ${grant.areas.length} einzelne Rechte` : t`Einzelne Rechte dazugeben`}
      </summary>
      <ul className="mt-3 mb-1 grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {AREA_IDS.filter((area) => !LEVEL_AREAS[grant.level].includes(area)).map((area) => (
          <li key={area} className="flex items-start gap-2.5">
            <span className="mt-0.5">
              <Checkbox
                label={t`${AREA[area].title} auf ${name}`}
                checked={grant.areas.includes(area)}
                onChange={(on) => onChange(on ? [...grant.areas, area] : grant.areas.filter((entry) => entry !== area))}
              />
            </span>
            <span>
              {AREA[area].title}
              <span className="block text-xs text-faint">{AREA[area].hint}</span>
            </span>
          </li>
        ))}
      </ul>
    </details>
  )
}

const QUOTA_MEMORY = [2, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128].map((size) => size * 1024)
const QUOTA_SERVERS = [1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 30, 50]
const numbers = (list: number[], own: number, say: (value: number) => string) =>
  [...new Set([...list, own])].sort((one, other) => one - other).map((value) => ({ value: String(value), label: say(value) }))

export function QuotaFields({ quota, onChange }: { quota: Quota | null; onChange: (quota: Quota | null) => void }) {
  return (
    <div className="text-sm">
      <div className="flex items-center justify-between gap-6">
        <span>
          <span className="font-medium">{t`Eigene Server anlegen`}</span>
          <span className="block text-xs text-faint">{t`Mit einer Grenze. Headland sucht den Rechner mit dem meisten Platz.`}</span>
        </span>
        <Switch
          label={t`Eigene Server anlegen`}
          checked={quota !== null}
          onChange={(on) => onChange(on ? { servers: 1, memory: 4096 } : null)}
        />
      </div>
      {quota && (
        <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3">
          <span className="flex items-center gap-2.5">
            {t`Server¦mehrere`}
            <Select
              label={t`Höchstens so viele Server`}
              value={String(quota.servers)}
              options={numbers(QUOTA_SERVERS, quota.servers, String)}
              onChange={(value) => onChange({ ...quota, servers: Number(value) })}
            />
          </span>
          <span className="flex items-center gap-2.5">
            {t`RAM zusammen`}
            <Select
              label={t`RAM zusammen`}
              value={String(quota.memory)}
              options={numbers(QUOTA_MEMORY, quota.memory, gigabytes)}
              onChange={(value) => onChange({ ...quota, memory: Number(value) })}
            />
          </span>
        </div>
      )}
    </div>
  )
}

export function RightsPicker({
  rights,
  owned = [],
  locked = false,
  onChange,
}: {
  rights: Rights
  owned?: (Seen & { id: string })[]
  locked?: boolean
  onChange: (rights: Rights) => void
}) {
  const me = useMe()
  const servers = useApi<Server[]>('servers')
  const roles = useApi<Role[]>('roles')
  const change = (patch: Partial<Rights>) => onChange({ ...rights, ...patch })
  const grantOf = (id: string) => rights.servers.find((grant) => grant.id === id)
  const setGrant = (id: string, grant: Grant | null) =>
    change({ servers: [...rights.servers.filter((entry) => entry.id !== id), ...(grant ? [grant] : [])] })
  return (
    <>
      {me.admin && (
        <div className="flex items-center justify-between gap-6 text-sm">
          <span>
            <span className="font-medium">{t`Administrator`}</span>
            <span className="block text-xs text-faint">{t`Darf alles, auch Rollen und Rechte vergeben.`}</span>
          </span>
          <Switch label={t`Administrator`} checked={rights.admin} disabled={locked} onChange={(admin) => change({ admin })} />
        </div>
      )}
      {!rights.admin && (
        <>
          <div className="flex items-center justify-between gap-6 text-sm">
            <span>
              <span className="font-medium">{t`Rolle`}</span>
              <span className="block text-xs text-faint">{t`Öffnet Bereiche der Verwaltung oder alle Server auf einmal.`}</span>
            </span>
            <Select
              label={t`Rolle`}
              value={rights.role ?? NO_ROLE}
              options={[{ value: NO_ROLE, label: t`Keine` }, ...(roles.data ?? []).map(({ id, name }) => ({ value: id, label: name }))]}
              onChange={(role) => change({ role: role === NO_ROLE ? null : role })}
              className="w-40"
            />
          </div>
          <QuotaFields quota={rights.quota} onChange={(quota) => change({ quota })} />
          <div className="text-sm">
            <span className="font-medium">{t`Server¦mehrere`}</span>
            {servers.data && servers.data.length === 0 && <p className="text-soft">{t`Es gibt noch keinen.`}</p>}
            <ul className="mt-1.5">
              {(servers.data ?? []).map(({ id, name }) => {
                const grant = grantOf(id)
                const own = owned.some((entry) => entry.id === id && entry.owner)
                return (
                  <li key={id} className="border-t border-line py-2.5">
                    <div className="flex items-center justify-between gap-4">
                      <span className="min-w-0 truncate">{name}</span>
                      {own ? (
                        <span className="py-1 text-soft">{t`Gehört dieser Person`}</span>
                      ) : (
                        <Select
                          label={t`Zugriff auf ${name}`}
                          value={grant?.level ?? ''}
                          options={LEVELS}
                          onChange={(level) => setGrant(id, level ? { id, level, areas: grant?.areas ?? [] } : null)}
                          className="w-36"
                        />
                      )}
                    </div>
                    {!own && grant && grant.level !== 'manage' && (
                      <AreaPicks name={name} grant={grant} onChange={(areas) => setGrant(id, { ...grant, areas })} />
                    )}
                  </li>
                )
              })}
            </ul>
            <dl className="mt-3 grid gap-1 border-t border-line pt-3 text-xs text-faint">
              {STAGES.map(({ value, label, hint }) => (
                <div key={value}>
                  <dt className="inline text-soft">{label}:</dt> <dd className="inline">{hint}</dd>
                </div>
              ))}
            </dl>
          </div>
        </>
      )}
    </>
  )
}
