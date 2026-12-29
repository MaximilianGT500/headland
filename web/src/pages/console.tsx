import { ArrowRightLeft, Copy, Download, Megaphone, MoreHorizontal, Trash2 } from 'lucide-react'
import { useNavigate } from '@tanstack/react-router'
import { useCallback, useMemo, useRef, useState, type FormEvent } from 'react'
import { may } from '@shared/rights.ts'
import { SOFTWARE_INFO } from '@shared/software.ts'
import type { CommandNode, ConsoleLine, Host, LiveStats, NodeInfo, ServerDetail } from '@shared/types.ts'
import { AiPanel, useAi, type Ai } from '../app/ai.tsx'
import { GeneratingBar } from '../app/generate.tsx'
import { More } from '../app/more.tsx'
import { Macros } from '../app/macros.tsx'
import { isUp, PowerButtons } from '../app/power.tsx'
import { HeldNotice, ProblemNotice, RunningJob, useServer, useKnownServer } from '../app/server.tsx'
import { VerdictNotice } from '../app/verdict.tsx'
import { useMe } from '../app/session.tsx'
import { readLog, type LogLine } from '../lib/ansi.ts'
import { fieldsOf, send, useApi, useSend } from '../lib/api.ts'
import { complete } from '../lib/complete.ts'
import { bytes, decimal, duration, gigabytes, percent } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { useLive } from '../lib/live.ts'
import { useFilters } from '../lib/search.ts'
import { settingsOf } from '../lib/settings.ts'
import { useWide } from '../lib/wide.ts'
import { STATE } from '../lib/words.ts'
import { Button, Choice, CopyButton, Field, Input, SearchField, Select, Switch } from '../ui/controls.tsx'
import { Loaded, Page, Section } from '../ui/layout.tsx'
import { Meter, StatusMark, type Tone } from '../ui/marks.tsx'
import { complain, complainOutsideFields, Confirm, Dialog, Drawer, Menu, notify } from '../ui/overlay.tsx'
import { Prompt, Terminal } from '../ui/terminal.tsx'
import { EventList } from './events.tsx'

const KEEP = 1500
const BESIDE = '(min-width: 80rem)'
const MOST_BELOW = 60

type Filter = 'all' | 'warn' | 'error' | 'chat'
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: t`Alles` },
  { value: 'warn', label: t`Warnungen` },
  { value: 'error', label: t`Fehler` },
  { value: 'chat', label: t`Chat` },
]

export function useConsole(id: string): LogLine[] {
  const [lines, setLines] = useState<LogLine[]>([])
  const waiting = useRef<ConsoleLine[]>([])
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flush = () => {
    timer.current = null
    const items = waiting.current
    waiting.current = []
    setLines((before) => {
      const cleared = items.findLastIndex(({ seq }) => seq === 0)
      const next = cleared >= 0 ? [] : before.slice(-KEEP)
      let weight = next.at(-1)?.weight ?? 'info'
      for (const item of items.slice(cleared + 1).slice(-KEEP)) {
        const line = readLog(item, weight)
        weight = line.weight
        next.push(line)
      }
      return next.slice(-KEEP)
    })
  }
  useLive<ConsoleLine>(`console:${id}`, (items, first) => {
    if (first) waiting.current = [{ seq: 0, text: '' }, ...items]
    else waiting.current.push(...items)
    timer.current ??= setTimeout(flush, first ? 0 : 60)
  })
  return lines
}

export const tickTone = (tick: number | null): Tone => (tick === null ? 'off' : tick > 50 ? 'fail' : tick > 40 ? 'wait' : 'ok')
export const rateOf = (tick: number) => Math.min(20, 1000 / Math.max(tick, 0.001))

function Reading({ label, value, note, share, tone }: { label: string; value: string; note?: string; share?: number | null; tone?: Tone }) {
  return (
    <div className="min-w-0">
      <div className="flex h-[1lh] flex-wrap items-baseline justify-between gap-x-2 overflow-hidden text-xs text-faint">
        {label}
        {note && <span className="num whitespace-nowrap">{note}</span>}
      </div>
      <div className={`num mt-0.5 truncate text-base font-medium ${tone === 'fail' ? 'text-fail' : tone === 'wait' ? 'text-wait' : ''}`}>
        {value}
      </div>
      {share !== undefined && <Meter label={label} share={share} tone={tone ?? 'ok'} className="mt-1.5" />}
    </div>
  )
}

function Readings({ server }: { server: ServerDetail }) {
  const [stats, setStats] = useState<LiveStats | null>(null)
  const running = isUp(server)
  useLive<LiveStats>(running ? `stats:${server.id}` : null, (items) => setStats(items.at(-1) ?? null))
  const live = running ? stats : null
  const cores = server.settings.cpus
  const cpu = live?.cpu ?? (running ? server.cpu : null)
  const used = live?.used ?? (running ? server.used : null)
  const memory = server.memory * 1024 * 1024
  const tick = live?.tick ?? (running ? server.tick : null)
  const cpuShare = cpu === null ? null : cores > 0 ? cpu / 100 / cores : Math.min(1, cpu / 400)
  const proxy = SOFTWARE_INFO[server.software].proxy
  return (
    <div className="grid grid-cols-2 gap-x-8 gap-y-5 border-t border-line py-5 sm:grid-cols-3 lg:grid-cols-5">
      <Reading
        label={t`Spieler`}
        value={t`${server.online.length} von ${server.slots}`}
        share={server.online.length / Math.max(1, server.slots)}
      />
      {!proxy && (
        <Reading
          label="TPS"
          value={tick === null ? '–' : decimal(rateOf(tick))}
          note={tick === null ? '' : t`${decimal(tick)} ms je Tick`}
          share={tick === null ? 0 : Math.min(1, tick / 50)}
          tone={tickTone(tick)}
        />
      )}
      <Reading
        label="CPU"
        value={cpu === null ? '–' : percent(cpu / 100)}
        note={cores > 0 ? t`höchstens ${percent(cores)}` : t`100 % ist ein Kern`}
        share={cpuShare}
      />
      <Reading
        label="RAM"
        value={used === null ? '–' : bytes(used)}
        note={t`von ${gigabytes(server.memory)}`}
        share={used === null ? 0 : used / memory}
        tone={used !== null && used / memory > 0.95 ? 'wait' : 'ok'}
      />
      <Reading
        label={t`Läuft seit`}
        value={server.startedAt && running ? duration((Date.now() - server.startedAt) / 1000) : '–'}
        note={live ? t`${bytes(live.sent)}/s raus` : ''}
      />
    </div>
  )
}

function Address({ server }: { server: ServerDetail }) {
  if (server.proxy) return <span data-ui="plate" className="text-sm text-soft">{t`Erreichbar über den Proxy`}</span>
  const name = server.address || location.hostname
  const address = server.port === 25565 ? name : `${name}:${server.port}`
  return (
    <span data-ui="plate" className="flex items-center gap-1 text-sm text-soft">
      <span className="font-mono text-xs">{address}</span>
      <CopyButton text={address} label={t`Adresse kopieren`} />
    </span>
  )
}

function trailOf(lines: LogLine[], seq: number): string {
  const from = lines.findIndex((line) => line.seq === seq)
  if (from < 0) return ''
  const below = lines.slice(from + 1, from + 1 + MOST_BELOW)
  const end = below.findIndex(({ time }) => time !== null)
  return [lines[from]!, ...(end < 0 ? below : below.slice(0, end))].map(({ head, plain }) => (head ? `${head} ${plain}` : plain)).join('\n')
}

function ConsoleView({ server, ai, open, onOpen }: { server: ServerDetail; ai: Ai; open: boolean; onOpen: (open: boolean) => void }) {
  const lines = useConsole(server.id)
  const beside = useWide(BESIDE)
  const [filter, setFilter] = useState<Filter>('all')
  const [text, setText] = useState('')
  const manage = may(server, 'console')
  const commands = useApi<CommandNode>(`servers/${server.id}/commands`, {}, manage)
  const command = useSend((entry: string) => send('POST', `servers/${server.id}/command`, { text: entry }), [])
  const shown = useMemo(() => {
    const wanted = text.trim().toLowerCase()
    if (filter === 'all' && !wanted) return lines
    return lines.filter(
      (line) =>
        (filter === 'all' || (filter === 'chat' ? line.chat : filter === 'error' ? line.weight === 'error' : line.weight !== 'info')) &&
        (!wanted || line.plain.toLowerCase().includes(wanted)),
    )
  }, [lines, filter, text])
  const ask = ai.ready
    ? {
        label: t`KI fragen`,
        onAsk: (seq: number) => {
          onOpen(true)
          ai.ask(t`Was bedeutet diese Meldung, und wie behebe ich das?`, trailOf(lines, seq))
        },
      }
    : undefined
  return (
    <div className="mb-[calc(-3.5rem*var(--flush,1))] flex h-[calc(100dvh-14.5rem-var(--room,0rem))] min-h-96 gap-8 border-t border-line pt-4 max-lg:mb-0 max-lg:h-[70dvh]">
      <section aria-label={t`Konsole`} className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-2 pb-3">
          <div className="mr-auto">
            <Choice label={t`Zeilen`} value={filter} options={FILTERS} onChange={setFilter} />
          </div>
          <SearchField
            value={text}
            onChange={setText}
            placeholder={t`In der Konsole suchen`}
            className="w-full max-sm:order-last sm:w-60"
          />
          {ai.offered && !(open && beside) && (
            <Button aria-expanded={open} busy={ai.busy} onClick={() => onOpen(true)}>
              {t`KI fragen`}
            </Button>
          )}
        </div>
        <Terminal
          lines={shown}
          ask={ask}
          className="flex-1 border-y border-line"
          empty={
            <p className="py-6 font-sans text-sm text-soft">
              {lines.length > 0
                ? t`Dazu gibt es keine Zeile.`
                : isUp(server)
                  ? t`Gleich erscheint hier die Ausgabe des Servers.`
                  : t`Der Server ist aus. Starte ihn, dann siehst du hier, was er tut.`}
            </p>
          }
        />
        <Macros server={server} />
        {manage && (
          <div className="pt-3">
            <Prompt
              disabled={!isUp(server)}
              placeholder={isUp(server) ? t`Befehl, Tab ergänzt` : t`Erst starten, dann Befehle schicken`}
              complete={(entry) => complete(commands.data, entry, server.online)}
              onSend={(entry) => command.mutate(entry, { onError: complain })}
            />
          </div>
        )}
      </section>
      {ai.offered && open && beside && (
        <AiPanel server={server} ai={ai} onClose={() => onOpen(false)} className="w-96 shrink-0 border-l border-line pl-8 2xl:w-120" />
      )}
      {ai.offered && !beside && (
        <Drawer open={open} onClose={() => onOpen(false)} title={t`KI`}>
          <AiPanel server={server} ai={ai} className="h-full pt-4" />
        </Drawer>
      )}
    </div>
  )
}

function Watch({ server }: { server: ServerDetail }) {
  const ai = useAi(server)
  const [{ ai: shown }, setFilters] = useFilters()
  const onOpen = useCallback((open: boolean) => setFilters({ ai: open ? 'open' : '' }), [setFilters])
  return (
    <>
      <RunningJob server={server.id} />
      <GeneratingBar server={server} />
      <HeldNotice server={server} />
      <ProblemNotice
        server={server}
        onAsk={
          ai.ready
            ? (title) => {
                onOpen(true)
                ai.ask(t`Headland meldet: „${title}“. Woran liegt das, und wie behebe ich es?`)
              }
            : undefined
        }
      />
      {may(server, 'content') && <VerdictNotice server={server} />}
      {settingsOf(server).note && (
        <p className="border-t border-line py-3 text-sm whitespace-pre-line text-soft">{settingsOf(server).note}</p>
      )}
      <Readings server={server} />
      {server.level !== 'view' || may(server, 'console') ? (
        <ConsoleView server={server} ai={ai} open={shown === 'open'} onOpen={onOpen} />
      ) : (
        <Section title={t`Verlauf`}>
          <EventList server={server.id} />
        </Section>
      )}
    </>
  )
}

export function ConsolePage() {
  const server = useServer()
  const known = useKnownServer()
  return (
    <Page
      title={known?.name ?? t`Server`}
      back={{ to: '/server', label: t`Server¦mehrere` }}
      mark={known && <StatusMark {...STATE[known.state]} />}
      actions={
        server.data && (
          <>
            <Address server={server.data} />
            <PowerButtons server={server.data} solid />
            <More server={server.data} />
          </>
        )
      }
    >
      <Loaded query={server}>{(data) => <Watch key={data.id} server={data} />}</Loaded>
    </Page>
  )
}
