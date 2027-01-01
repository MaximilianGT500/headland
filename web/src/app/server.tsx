import { useParams } from '@tanstack/react-router'
import { Fragment, type ReactNode } from 'react'
import { may, type Area } from '@shared/rights.ts'
import type { Fix, Held, Server, ServerDetail } from '@shared/types.ts'
import { send, useApi, useSend } from '../lib/api.ts'
import { useJobs } from '../lib/live.ts'
import { useGo } from '../lib/search.ts'
import { say, t } from '../lib/i18n.ts'
import { STATE } from '../lib/words.ts'
import { Button } from '../ui/controls.tsx'
import { Empty, Loaded, Notice, Page, Raw } from '../ui/layout.tsx'
import { Progress, StatusMark } from '../ui/marks.tsx'
import { complain, notify } from '../ui/overlay.tsx'
import { GeneratingBar } from './generate.tsx'
import { usePower } from './power.tsx'
import { canSearch, SearchCause } from './verdict.tsx'

const useServerId = () => (useParams({ strict: false }) as { id: string }).id
export const useServer = () => {
  const id = useServerId()
  return useApi<ServerDetail>(`servers/${id}`)
}

export const useKnownServer = (): Server | undefined => {
  const id = useServerId()
  const listed = useApi<Server[]>('servers').data?.find((entry) => entry.id === id)
  return useServer().data ?? listed
}

export const useServerJob = (id: string) => useJobs().find((job) => job.server === id && job.state === 'running') ?? null

export function RunningJob({ server }: { server: string }) {
  const job = useServerJob(server)
  if (!job) return null
  return (
    <div role="status" className="border-t border-line py-4 text-sm">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <span className="font-medium">{say(job.title)}</span>
        <span className="min-w-0 truncate text-soft">{say(job.step) || t`Startet`}</span>
      </div>
      <Progress share={job.progress} label={say(job.title)} />
    </div>
  )
}

export function ServerPage({
  title,
  area,
  intro,
  actions,
  children,
}: {
  title: string | ((server: Server | undefined) => string)
  area?: Area
  intro?: ReactNode
  actions?: (server: ServerDetail) => ReactNode
  children: (server: ServerDetail) => ReactNode
}) {
  const server = useServer()
  const known = useKnownServer()
  const allowed = server.data && (!area || may(server.data, area))
  return (
    <Page
      title={typeof title === 'string' ? title : title(known)}
      intro={intro}
      actions={allowed && actions ? <Fragment key={server.data!.id}>{actions(server.data!)}</Fragment> : undefined}
      {...(known ? { back: { to: `/server/${known.id}`, label: known.name } } : {})}
      mark={known && <StatusMark {...STATE[known.state]} />}
    >
      <Loaded query={server}>
        {(data) =>
          !area || may(data, area) ? (
            <Fragment key={data.id}>
              <RunningJob server={data.id} />
              <GeneratingBar server={data} />
              <HeldNotice server={data} />
              {children(data)}
            </Fragment>
          ) : (
            <Empty title={t`Dafür fehlt dir das Recht`}>{t`Bitte die Person, die diesen Server verwaltet, um mehr Rechte.`}</Empty>
          )
        }
      </Loaded>
    </Page>
  )
}

const HELD: Record<Held, { title: string; text: string }> = {
  locked: {
    title: t`Dieser Server ist gesperrt`,
    text: t`Er läuft nicht und lässt sich nicht starten, bis ihn die Verwaltung wieder freigibt.`,
  },
  paused: { title: t`Der Rechner ist in Wartung`, text: t`Du siehst alles, ändern kannst du erst danach wieder etwas.` },
}

export function HeldNotice({ server }: { server: Server }) {
  if (!server.held) return null
  return (
    <Notice tone="wait" title={HELD[server.held].title}>
      {HELD[server.held].text}
    </Notice>
  )
}

export function ProblemNotice({ server, onAsk }: { server: ServerDetail; onAsk?: ((title: string) => void) | undefined }) {
  const { problem } = server
  const { act } = usePower(server.id)
  const go = useGo()
  const fix = useSend(
    async (wanted: Fix) => {
      const { settings } = server
      if (wanted.kind === 'java') await send('PUT', `servers/${server.id}`, { ...settings, java: wanted.java })
      if (wanted.kind === 'memory') await send('PUT', `servers/${server.id}`, { ...settings, memory: wanted.memory })
      if (wanted.kind === 'port') await send('PUT', `servers/${server.id}`, { ...settings, port: wanted.port })
      if (wanted.kind === 'disable') await send('POST', `servers/${server.id}/content/toggle`, { paths: [wanted.path], on: false })
    },
    [`servers/${server.id}`, 'servers'],
  )
  if (!problem) return null
  const wanted = problem.fix
  const title = say(problem.title)
  return (
    <Notice
      tone={server.state === 'crashed' || server.state === 'broken' ? 'fail' : 'wait'}
      title={title}
      action={
        <>
          {wanted &&
            may(server, wanted.kind === 'install' || wanted.kind === 'disable' ? 'content' : 'settings') &&
            (wanted.kind === 'install' ? (
              <Button onClick={() => go(`/server/${server.id}/inhalte`, { view: 'suche', q: wanted.query })}>{say(wanted.label)}</Button>
            ) : (
              <Button
                busy={fix.isPending}
                onClick={() =>
                  fix.mutate(wanted, {
                    onSuccess: () => {
                      notify(say(wanted.label), t`Der Server startet damit neu.`)
                      act('start')
                    },
                    onError: complain,
                  })
                }
              >
                {say(wanted.label)}
              </Button>
            ))}
          {!wanted && canSearch(server) && may(server, 'content') && <SearchCause server={server} />}
          {onAsk && <Button look={wanted ? 'quiet' : 'line'} onClick={() => onAsk(title)}>{t`KI fragen`}</Button>}
        </>
      }
    >
      {say(problem.text)}
      {problem.line && <Raw className="mt-2 max-h-24 overflow-hidden text-faint">{problem.line}</Raw>}
    </Notice>
  )
}
