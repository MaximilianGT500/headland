import { useState, type SubmitEvent } from 'react'
import { may } from '@shared/rights.ts'
import { SOFTWARE_INFO } from '@shared/software.ts'
import type { GenerateInfo, Generating, Realm, ServerDetail } from '@shared/types.ts'
import { fieldsOf, send, useApi, useSend } from '../lib/api.ts'
import { count, decimal, duration, few, percent } from '../lib/format.ts'
import { say, t } from '../lib/i18n.ts'
import { Button, Choice, Field, Input } from '../ui/controls.tsx'
import { Loaded, Notice, Section } from '../ui/layout.tsx'
import { Progress } from '../ui/marks.tsx'
import { complain, Confirm } from '../ui/overlay.tsx'

const REALMS: { value: Realm; label: string }[] = [
  { value: 'overworld', label: t`Oberwelt` },
  { value: 'the_nether', label: t`Nether` },
  { value: 'the_end', label: t`Ende` },
]

export const canGenerate = (server: ServerDetail) =>
  may(server, 'worlds') && !SOFTWARE_INFO[server.software].proxy && SOFTWARE_INFO[server.software].content !== null

const isBusy = (generating: Generating | null | undefined) => generating?.state === 'preparing' || generating?.state === 'running'

function standOf({ state, chunks, share, left, rate, note }: Generating): string {
  if (state === 'preparing') return say(note ?? '') || t`Gleich geht es los`
  if (state === 'paused') return t`Angehalten bei ${percent(share)}`
  return [
    percent(share),
    t`${count(chunks)} Chunks`,
    ...(rate === null ? [] : [t`${decimal(rate)} je Sekunde`]),
    ...(left === null ? [] : [t`noch ${duration(left)}`]),
  ].join(', ')
}

export function GeneratingBar({ server }: { server: ServerDetail }) {
  const { generating } = server
  const act = useSend((action: 'pause' | 'continue' | 'cancel') => send('PUT', `servers/${server.id}/generate`, { action }), [])
  const run = (action: 'pause' | 'continue' | 'cancel') => act.mutate(action, { onError: complain })
  if (!generating) return null
  const allowed = may(server, 'worlds')
  const close = allowed && (
    <Button look="quiet" busy={act.isPending} onClick={() => run('cancel')}>
      {t`Schließen`}
    </Button>
  )
  if (generating.state === 'failed')
    return (
      <Notice tone="fail" title={t`Die Welt ließ sich nicht erzeugen`} action={close}>
        {say(generating.note ?? '')}
      </Notice>
    )
  if (generating.state === 'done')
    return (
      <Notice tone="ok" title={t`Die Welt ist erzeugt`} action={close}>
        {t`${count(generating.chunks)} Chunks sind fertig. Beim Erkunden ruckelt es dort nicht mehr.`}
      </Notice>
    )
  const title = generating.state === 'preparing' ? t`Welt wird vorbereitet` : t`Welt wird erzeugt`
  return (
    <div role="status" className="border-t border-line py-4 text-sm">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <span className="font-medium">{title}</span>
        <span className="num min-w-0 text-soft">{standOf(generating)}</span>
      </div>
      <Progress share={generating.state === 'preparing' ? null : generating.share} label={title} />
      {allowed && generating.state !== 'preparing' && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            busy={act.isPending && act.variables !== 'cancel'}
            onClick={() => run(generating.state === 'paused' ? 'continue' : 'pause')}
          >
            {generating.state === 'paused' ? t`Fortsetzen` : t`Anhalten`}
          </Button>
          <Button look="quiet" busy={act.isPending && act.variables === 'cancel'} onClick={() => run('cancel')}>
            {t`Abbrechen`}
          </Button>
        </div>
      )}
    </div>
  )
}

export function GenerateSection({ server }: { server: ServerDetail }) {
  const [radius, setRadius] = useState('2000')
  const [realm, setRealm] = useState<Realm>('overworld')
  const [asking, setAsking] = useState(false)
  const info = useApi<GenerateInfo>(`servers/${server.id}/generate`)
  const start = useSend(
    () => send('POST', `servers/${server.id}/generate`, { radius: Number(radius), realm }),
    [`servers/${server.id}/generate`],
  )
  const chunks = Math.ceil((Number(radius) * 2) / 16) ** 2
  const problem = start.error ? (fieldsOf(start.error).radius ?? start.error.message) : null
  const run = () => start.mutateAsync(undefined).catch(() => undefined)
  return (
    <Section title={t`Welt vorab erzeugen`}>
      <p className="max-w-prose pb-5 text-sm text-soft">
        {t`Neue Chunks sind die teuerste Arbeit für den Server. Erzeugst du sie vorher, ruckelt es später nicht, wenn jemand losläuft.`}
      </p>
      <Loaded query={info}>
        {({ installed, needs }) => {
          const submit = (event: SubmitEvent) => {
            event.preventDefault()
            if (needs === 'restart' && server.online.length > 0) setAsking(true)
            else void run()
          }
          return (
            <form onSubmit={submit} noValidate className="grid gap-5">
              <Field label={t`Dimension`}>
                {() => (
                  <span className="flex">
                    <Choice label={t`Dimension`} value={realm} options={REALMS} onChange={setRealm} />
                  </span>
                )}
              </Field>
              <Field
                label={t`Umkreis um den Mittelpunkt`}
                error={problem}
                hint={Number(radius) > 0 ? t`Das sind etwa ${count(chunks)} Chunks.` : t`Trag eine Zahl ein.`}
              >
                {(id) => (
                  <span className="flex flex-wrap items-center gap-2.5 text-sm">
                    <Input
                      id={id}
                      inputMode="numeric"
                      value={radius}
                      aria-invalid={Boolean(problem)}
                      onChange={(event) => setRadius(event.target.value.replace(/\D/g, ''))}
                      className="num w-28 text-right"
                    />
                    {t`Blöcke`}
                    <Button type="submit" busy={start.isPending} disabled={isBusy(server.generating)} className="ml-2 h-9">
                      {needs === 'nothing'
                        ? t`Welt erzeugen`
                        : needs === 'restart'
                          ? t`Neu starten und erzeugen`
                          : t`Server starten und erzeugen`}
                    </Button>
                  </span>
                )}
              </Field>
              {needs !== 'nothing' && (
                <p className="max-w-prose text-sm text-soft">
                  {installed
                    ? t`Chunky ist schon installiert, geladen wird es beim nächsten Start.`
                    : t`Headland installiert dafür Chunky. Geladen wird es beim nächsten Start.`}
                </p>
              )}
              <Confirm
                asked={asking}
                onClose={() => setAsking(false)}
                title={t`Server neu starten?`}
                text={t`Gerade online: ${few(server.online, 3)}. Beim Neustart verlieren alle kurz die Verbindung.`}
                action={t`Neu starten und erzeugen`}
                onConfirm={run}
              />
            </form>
          )
        }}
      </Loaded>
    </Section>
  )
}
