import { Search } from 'lucide-react'
import type { ReactNode } from 'react'
import { SOFTWARE_INFO } from '@shared/software.ts'
import type { Job, Server, Verdict } from '@shared/types.ts'
import { send, useApi, useSend } from '../lib/api.ts'
import { duration, listed, plural } from '../lib/format.ts'
import { say, t } from '../lib/i18n.ts'
import { useGo } from '../lib/search.ts'
import { Button } from '../ui/controls.tsx'
import { Notice } from '../ui/layout.tsx'
import { Raw } from '../ui/layout.tsx'
import { complain, notify } from '../ui/overlay.tsx'
import { isUp, usePower } from './power.tsx'
import { useServerJob } from './server.tsx'

type Found = Verdict['files'][number]

export const canSearch = (server: Pick<Server, 'software' | 'state'>) => SOFTWARE_INFO[server.software].content !== null && !isUp(server)

export function SearchCause({ server, look = 'line' }: { server: Pick<Server, 'id'>; look?: 'line' | 'quiet' }) {
  const job = useServerJob(server.id)
  const search = useSend(() => send<{ job: Job }>('POST', `servers/${server.id}/content/search`), [])
  return (
    <Button
      look={look}
      icon={<Search size={14} />}
      disabled={Boolean(job)}
      busy={search.isPending}
      onClick={() => search.mutate(undefined, { onError: complain })}
    >
      {t`Ursache suchen`}
    </Button>
  )
}

function Reason({ problem }: Pick<Found, 'problem'>) {
  return (
    <>
      {say(problem.title)}. {say(problem.text)}
      {problem.line && <Raw className="mt-2 max-h-24 overflow-hidden text-faint">{problem.line}</Raw>}
    </>
  )
}

function told(verdict: Verdict): { tone: 'ok' | 'wait' | 'fail'; title: string; text: ReactNode } {
  const { kind, files, rest, solved, runs, seconds } = verdict
  const effort = t`Herausgefunden in ${plural(runs, t`Probelauf`, t`Probeläufen`)}, ${duration(seconds)}.`
  if (kind === 'clean')
    return {
      tone: 'wait',
      title: t`Eine Kopie mit neuer Welt startet`,
      text: t`An den Mods oder Plugins liegt es also nicht, eher an der Welt. Ein Backup von ihr hilft dann weiter.`,
    }
  if (kind === 'bare')
    return { tone: 'fail', title: t`An den Mods oder Plugins liegt es nicht`, text: <Reason problem={files[0]!.problem} /> }
  if (kind === 'updates') {
    if (files.length === 0)
      return {
        tone: 'ok',
        title: t`${plural(rest, t`Update`, t`Updates`)} getestet und installiert`,
        text: t`Die Kopie des Servers ist damit gestartet. Läuft er gerade, gelten sie ab dem nächsten Start.`,
      }
    return {
      tone: 'wait',
      title: t`${listed(files.map(({ name, number }) => `${name} ${number ?? ''}`.trim()))} ausgelassen`,
      text: (
        <>
          {t`Damit startet eine Kopie des Servers nicht.`}{' '}
          {rest > 0 && t`${plural(rest, t`anderes Update ist`, t`andere Updates sind`)} installiert.`}{' '}
          <Reason problem={files[0]!.problem} />
        </>
      ),
    }
  }
  const groups = Object.values(Object.groupBy(files, ({ group }) => group)).map((group) => group!)
  const quarrel = groups.length === 1 && files.length > 1
  const names = listed(files.map(({ name }) => name))
  return {
    tone: 'fail',
    title: quarrel
      ? t`${names} vertragen sich nicht`
      : files.length === 1
        ? t`${names} verhindert den Start`
        : t`${names} verhindern den Start`,
    text: (
      <>
        {quarrel ? t`Einzeln startet der Server mit ihnen, zusammen nicht. Schalte eine davon aus.` : t`Ohne sie startet der Server.`}{' '}
        {!solved && t`Danach gibt es noch einen anderen Fehler. Such dann noch einmal.`} {effort}
        {files[0]!.problem.line && <Raw className="mt-2 max-h-24 overflow-hidden text-faint">{files[0]!.problem.line}</Raw>}
      </>
    ),
  }
}

export function VerdictNotice({ server }: { server: Pick<Server, 'id' | 'state'> }) {
  const area = `servers/${server.id}/content`
  const verdict = useApi<Verdict | null>(`${area}/verdict`).data
  const forget = useSend(() => send('DELETE', `${area}/verdict`), [area])
  const { act } = usePower(server.id)
  const go = useGo()
  const turnOff = useSend(
    async (paths: string[]) => {
      await send('POST', `${area}/toggle`, { paths, on: false })
      await send('DELETE', `${area}/verdict`)
    },
    [area],
  )
  if (!verdict || (verdict.kind !== 'updates' && isUp(server))) return null
  const { tone, title, text } = told(verdict)
  const { files, kind } = verdict
  const single = new Set(files.map(({ group }) => group)).size === files.length
  return (
    <Notice
      tone={tone}
      title={title}
      action={
        <>
          {kind === 'culprits' &&
            (single ? (
              <Button
                busy={turnOff.isPending}
                onClick={() =>
                  turnOff.mutate(
                    files.map(({ path }) => path),
                    {
                      onSuccess: () => {
                        notify(t`Ausgeschaltet`, t`Der Server startet damit neu.`)
                        act('start')
                      },
                      onError: complain,
                    },
                  )
                }
              >
                {t`Ausschalten und starten`}
              </Button>
            ) : (
              files.map(({ path, name }) => (
                <Button key={path} busy={turnOff.isPending} onClick={() => turnOff.mutate([path], { onError: complain })}>
                  {t`${name} ausschalten`}
                </Button>
              ))
            ))}
          {kind === 'clean' && <Button onClick={() => go(`/server/${server.id}/backups`)}>{t`Backups ansehen`}</Button>}
          <Button look="quiet" busy={forget.isPending} onClick={() => forget.mutate(undefined, { onError: complain })}>
            {t`Ausblenden`}
          </Button>
        </>
      }
    >
      {text}
    </Notice>
  )
}
