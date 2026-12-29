import { useEffect } from 'react'
import type { PublicNotice, PublicServer } from '@shared/types.ts'
import { Ambient } from '../app/ambient.tsx'
import { BrandMark } from '../app/brand.tsx'
import { BrandLinks, NoticeList } from '../app/door.tsx'
import { useApi } from '../lib/api.ts'
import { useBrand } from '../lib/brand.ts'
import { few, plural } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { STATE } from '../lib/words.ts'
import { CopyButton } from '../ui/controls.tsx'
import { Empty, Loaded } from '../ui/layout.tsx'
import { StatusMark } from '../ui/marks.tsx'

function headline(servers: PublicServer[]): string {
  const running = servers.filter(({ state }) => state === 'running')
  if (running.length === 0) return t`Gerade ist kein Server an.`
  const players = running.reduce((sum, { online }) => sum + online, 0)
  const busy = plural(running.length, t`Server läuft`, t`Server laufen`)
  return players === 0 ? t`${busy}, niemand ist online.` : t`${busy}, ${plural(players, t`Spieler ist online`, t`Spieler sind online`)}.`
}

export function StatusPage() {
  const servers = useApi<PublicServer[]>('status', {}, true, 15_000)
  const notices = useApi<PublicNotice[]>('notices', {}, true, 60_000).data ?? []
  const brand = useBrand()
  const { title, text } = brand.status
  useEffect(() => {
    document.title = `${t`Status`} – ${brand.name}`
  }, [brand.name])
  return (
    <main data-frame className="relative isolate min-h-dvh px-4 py-10 sm:py-20">
      <Ambient />
      <div data-ui="body" className="mx-auto max-w-3xl">
        <BrandMark brand={brand} className="mb-10" />
        {notices.length > 0 && (
          <div className="mb-10 border-y border-line py-4">
            <NoticeList notices={notices} />
          </div>
        )}
        <Loaded query={servers}>
          {(list) =>
            list.length === 0 ? (
              <Empty title={t`Hier ist gerade nichts zu sehen`}>{t`Noch ist kein Server für diese Seite freigegeben.`}</Empty>
            ) : (
              <>
                <h1 className="pb-10 text-lead font-medium tracking-[-0.03em] text-balance">{title || headline(list)}</h1>
                {text && <p className="-mt-6 max-w-prose pb-10 whitespace-pre-line text-soft">{text}</p>}
                <ul className="border-t border-line">
                  {list.map((server) => (
                    <li key={server.id} className="grid gap-x-6 gap-y-1 border-b border-line py-4 sm:grid-cols-[1fr_auto]">
                      {server.page ? (
                        <a href={`/s/${server.page}`} className="w-fit font-medium underline-offset-4 hover:underline">
                          {server.name}
                        </a>
                      ) : (
                        <span className="font-medium">{server.name}</span>
                      )}
                      <span className="flex items-center gap-4 text-sm">
                        {server.state === 'running' && <span className="num text-soft">{t`${server.online} von ${server.slots}`}</span>}
                        <StatusMark {...STATE[server.state]} />
                      </span>
                      <span className="text-sm text-faint">{server.software}</span>
                      {server.address && (
                        <span className="flex items-center gap-1 text-soft sm:justify-self-end">
                          <span className="font-mono text-xs">{server.address}</span>
                          <CopyButton text={server.address} label={t`Adresse kopieren`} />
                        </span>
                      )}
                      {server.players && server.players.length > 0 && (
                        <span className="text-sm text-soft sm:col-span-2">{few(server.players, 20)}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )
          }
        </Loaded>
        <BrandLinks brand={brand} className="mt-12" />
      </div>
    </main>
  )
}
