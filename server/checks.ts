import { m, type Text } from '../shared/speech.ts'
import type { Check, CheckId, Host, NodeInfo, Server, Tone } from '../shared/types.ts'
import type { Right } from '../shared/rights.ts'

const GB = 1024 ** 3
const DAY = 24 * 60 * 60 * 1000
const FIRST: Record<Tone, number> = { fail: 0, wait: 1, off: 2, ok: 3 }

export interface Situation {
  now: number
  version: string
  main: { name: string; alone: boolean; host: Host }
  nodes: NodeInfo[]
  servers: Server[]
  lastBackups: Map<string, number>
  lastVisits: Map<string, number>
  hooks: { name: string; problem: Text | null }[]
  ai: { title: string; problem: Text }[]
  depot: boolean
  open: string[]
  secure: boolean
  news: { version: string } | null
}

type Found = Omit<Check, 'key'> & { key?: string; right: Right | null }

export function findChecks(now: Situation, sees: (right: Right) => boolean): Check[] {
  const found: Found[] = []
  const add = (id: CheckId, tone: Tone, right: Right | null, title: Text, text: Text | null, to: string | null, key = '') =>
    found.push({ id, tone, right, title, text, to, key })

  const machines = [
    { id: 'haupt', name: now.main.name, host: now.main.host as Host | null },
    ...now.nodes.map(({ id, name, host }) => ({ id, name, host })),
  ]
  for (const { id, name, host } of machines) {
    if (!host) continue
    const to = `/verwaltung/nodes/${id}`
    if (host.problem) add('docker', 'fail', 'nodes', m`Docker antwortet auf ${name} nicht`, host.problem, to, id)
    const free = host.disk - host.diskUsed
    if (free < Math.min(5 * GB, host.disk * 0.05))
      add('disk', 'fail', 'nodes', m`Auf ${name} ist fast kein Platz mehr`, m`Frei sind noch ${{ bytes: free }}.`, to, id)
    else if (free < host.disk * 0.1)
      add('disk', 'wait', 'nodes', m`Auf ${name} wird der Platz knapp`, m`Frei sind noch ${{ bytes: free }}.`, to, id)
    if (host.reserved > host.memory * 0.9)
      add(
        'memory',
        'wait',
        'nodes',
        m`${name} hat fast allen Arbeitsspeicher vergeben`,
        m`${{ bytes: host.reserved }} von ${{ bytes: host.memory }} gehören laufenden Servern.`,
        to,
        id,
      )
  }
  if (now.main.alone && now.nodes.length === 0)
    add(
      'node',
      'wait',
      'nodes',
      m`Noch kein Rechner für Minecraft-Server`,
      m`Hier läuft nur das Panel. Verbinde einen Node, dann legst du Server an.`,
      '/verwaltung/nodes',
    )
  for (const { id, name, up, problem, version } of now.nodes) {
    const to = `/verwaltung/nodes/${id}`
    if (!up) add('node', 'fail', 'nodes', m`${name} ist nicht erreichbar`, problem, to, id)
    else if (version && version !== now.version)
      add('version', 'wait', 'nodes', m`${name} hat eine andere Version`, m`Dort läuft ${version}, hier ${now.version}.`, to, id)
  }
  for (const { id, name, state } of now.servers) {
    if (state === 'crashed') add('crashed', 'fail', null, m`${name} ist abgestürzt`, null, `/server/${id}`, id)
    if (state === 'broken') add('crashed', 'fail', null, m`${name} ist nicht fertig eingerichtet`, null, `/server/${id}`, id)
  }
  const stale = now.servers.filter(
    ({ id, node, proxy }) =>
      node === null &&
      proxy === null &&
      (now.lastVisits.get(id) ?? 0) > now.now - 7 * DAY &&
      (now.lastBackups.get(id) ?? 0) < now.now - 7 * DAY,
  )
  if (stale.length > 0)
    add(
      'backups',
      'wait',
      null,
      m`Hier wird gespielt, aber nicht gesichert`,
      m`Seit einer Woche ohne Backup: ${{ list: stale.map(({ name }) => name) }}`,
      stale.length === 1 ? `/server/${stale[0]!.id}/backups` : '/verwaltung/server',
    )
  if (!now.depot && now.servers.length > 0)
    add(
      'depot',
      'off',
      'settings',
      m`Backups liegen nur auf demselben Rechner`,
      m`Geht er kaputt, sind sie mit weg. Eine Fernsicherung legt sie auch woanders ab.`,
      '/verwaltung/fernsicherung',
    )
  for (const [index, { name, problem }] of now.hooks.entries())
    if (problem) add('hooks', 'fail', 'settings', m`${name} nimmt keine Nachrichten an`, problem, '/verwaltung/melden', String(index))
  for (const [index, { title, problem }] of now.ai.entries())
    add('ai', 'wait', 'settings', m`Die KI ${title} antwortet nicht`, problem, '/verwaltung/ki', String(index))
  if (now.open.length > 0)
    add(
      'second',
      'wait',
      'people',
      m`Nicht alle in der Verwaltung haben einen zweiten Faktor`,
      m`Ohne ihn genügt ein Passwort: ${{ list: now.open }}`,
      '/verwaltung/personen',
    )
  if (!now.secure)
    add(
      'https',
      'wait',
      'settings',
      m`Diese Seite läuft ohne HTTPS`,
      m`Passwörter gehen dann lesbar durchs Netz. In der Anleitung steht, wie du es einrichtest.`,
      null,
    )
  if (now.news) add('update', 'wait', null, m`Version ${now.news.version} ist da`, m`Mit ${'sudo headland update'} holst du sie.`, null)

  return found
    .filter(({ right }) => right === null || sees(right))
    .sort((one, other) => FIRST[one.tone] - FIRST[other.tone])
    .map(({ right: _right, key = '', ...check }) => ({ ...check, key: `${check.id} ${key}` }))
}
