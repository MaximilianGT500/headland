import { useState } from 'react'
import { SOFTWARE_INFO, type Software } from '@shared/software.ts'
import type { GameVersion, Hit, PackPreview, Release } from '@shared/types.ts'
import { has } from '../app/nav.ts'
import { Creators, useMe } from '../app/session.tsx'
import { send, useApi, useSend } from '../lib/api.ts'
import { bytes, count, date, plural } from '../lib/format.ts'
import { useFilters, useGo } from '../lib/search.ts'
import { t } from '../lib/i18n.ts'
import { SOFTWARE_NAME } from '../lib/words.ts'
import { Button, Field, Select } from '../ui/controls.tsx'
import { Facts, Loaded, Loading, Notice, Page, Problem } from '../ui/layout.tsx'
import { Dialog } from '../ui/overlay.tsx'
import { Market } from './market.tsx'

const LOADERS: { value: Software | ''; label: string }[] = [
  { value: '', label: t`Jeder Loader` },
  ...(['fabric', 'neoforge', 'forge', 'quilt'] as const).map((value) => ({ value, label: SOFTWARE_NAME[value] })),
]

export function BlockedMods({ blocked }: { blocked: PackPreview['blocked'] }) {
  if (blocked.length === 0) return null
  return (
    <Notice tone="wait" title={plural(blocked.length, t`Mod musst du selbst holen`, t`Mods musst du selbst holen`)}>
      {t`Die Autoren erlauben den Download nur auf CurseForge. Lad sie dort und zieh sie später unter Mods hinein.`}
      <ul className="mt-2 grid gap-1">
        {blocked.map(({ name, page }) => (
          <li key={name}>
            {page ? (
              <a href={page} target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-ink">
                {name}
              </a>
            ) : (
              name
            )}
          </li>
        ))}
      </ul>
    </Notice>
  )
}

function PackDialog({ hit, onClose }: { hit: Hit | null; onClose: () => void }) {
  return (
    <Dialog open={hit !== null} onClose={onClose} title={hit?.title ?? ''}>
      {hit && <PackChoiceForm hit={hit} />}
    </Dialog>
  )
}

function PackChoiceForm({ hit }: { hit: Hit }) {
  const go = useGo()
  const releases = useApi<Release[]>(`market/${hit.source}/${hit.id}/releases`)
  const [chosen, setChosen] = useState('')
  const release = chosen || (releases.data?.find(({ channel }) => channel === 'release') ?? releases.data?.[0])?.id || ''
  const preview = useSend(
    (id: string) => send<PackPreview>('POST', 'packs/preview', { source: hit.source, project: hit.id, release: id }),
    [],
  )
  const createWith = () => go('/server/neu', { view: 'pack', source: hit.source, pack: hit.id, release })
  return (
    <Loaded query={releases}>
      {(list) => (
        <div className="grid grid-cols-1 gap-5">
          <Field label={t`Version`}>
            {(id) => (
              <Select
                id={id}
                label={t`Version`}
                value={release}
                options={list.slice(0, 100).map((entry) => ({
                  value: entry.id,
                  label: entry.number,
                  hint: t`Minecraft ${entry.gameVersions.at(-1) ?? '?'}, ${date(entry.publishedAt)}${entry.channel === 'release' ? '' : `, ${entry.channel}`}`,
                }))}
                onChange={(next) => {
                  setChosen(next)
                  preview.reset()
                }}
                className="h-9 max-w-full"
              />
            )}
          </Field>
          {preview.isPending && <Loading />}
          {preview.error && <Problem error={preview.error} />}
          {preview.data && (
            <>
              <Facts
                items={[
                  ['Minecraft', preview.data.version],
                  [t`Loader`, `${SOFTWARE_NAME[preview.data.software]} ${preview.data.loader ?? ''}`],
                  [t`Mods`, t`${count(preview.data.mods)}, zusammen ${bytes(preview.data.size)}`],
                  [
                    t`Weggelassen`,
                    preview.data.skipped > 0
                      ? plural(preview.data.skipped, t`Mod nur für den Client`, t`Mods nur für den Client`)
                      : t`Nichts`,
                  ],
                ]}
              />
              <BlockedMods blocked={preview.data.blocked} />
            </>
          )}
          <div className="flex justify-end gap-2">
            <Button onClick={() => preview.mutate(release)} busy={preview.isPending} disabled={!release}>
              {t`Was ist drin?`}
            </Button>
            <Button look="solid" onClick={createWith} disabled={!release}>
              {t`Server damit anlegen`}
            </Button>
          </div>
        </div>
      )}
    </Loaded>
  )
}

function Modpacks() {
  const me = useMe()
  const [search, setFilters] = useFilters()
  const [open, setOpen] = useState<Hit | null>(null)
  const versions = useApi<GameVersion[]>('catalog/vanilla/versions')
  const loader = (search.loader ?? '') as Software | ''
  return (
    <Page
      title={t`Modpacks`}
      intro={t`Such dir eins aus. Headland richtet Loader, Java und Mods ein und lässt weg, was nur der Client braucht.`}
    >
      <Market
        kind="modpack"
        admin={has(me, 'settings')}
        software={loader || null}
        version={search.version ?? null}
        extra={
          <>
            <Select label={t`Loader`} value={loader} options={LOADERS} onChange={(next) => setFilters({ loader: next, page: '' })} />
            <Select
              label="Minecraft"
              value={search.version ?? ''}
              options={[
                { value: '', label: t`Jede Version` },
                ...(versions.data ?? []).filter(({ stable }) => stable).map(({ id }) => ({ value: id, label: id })),
              ]}
              onChange={(version) => setFilters({ version, page: '' })}
            />
          </>
        }
        action={(hit) => <Button onClick={() => setOpen(hit)}>{t`Auswählen`}</Button>}
      />
      <PackDialog hit={open} onClose={() => setOpen(null)} />
    </Page>
  )
}

export const ModpacksPage = () => (
  <Creators title={t`Modpacks`}>
    <Modpacks />
  </Creators>
)
