import { inner, m } from '../shared/speech.ts'
import { SERVER_STATE, type Host, type Server } from '../shared/types.ts'
import { inOwn } from './speech.ts'

const LETTER = 6.6
const PAD = 10

const escapeXml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

export function badge(server: Server): string {
  const { title, tone } = SERVER_STATE[server.state]
  const text = server.state === 'running' ? inOwn(m`${server.online.length} von ${server.slots} online`) : inOwn(inner(title))
  const color = tone === 'ok' ? '#12a37f' : tone === 'fail' ? '#ff5147' : tone === 'wait' ? '#f5a524' : '#8c8c8c'
  const left = Math.round(server.name.length * LETTER) + PAD * 2
  const right = Math.round(text.length * LETTER) + PAD * 2 + 14
  const label = escapeXml(`${server.name}: ${text}`)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${left + right}" height="24" role="img" aria-label="${label}"><title>${label}</title><rect width="${left + right}" height="24" rx="4" fill="#000"/><rect x=".5" y=".5" width="${left + right - 1}" height="23" rx="3.5" fill="none" stroke="#363636"/><path d="M${left} 0v24" stroke="#363636"/><g font-family="Geist,Verdana,sans-serif" font-size="12" fill="#f5f5f5"><text x="${PAD}" y="16" textLength="${left - PAD * 2}">${escapeXml(server.name)}</text><circle cx="${left + PAD + 4}" cy="12" r="4" fill="${color}"/><text x="${left + PAD + 14}" y="16" textLength="${right - PAD * 2 - 14}">${escapeXml(text)}</text></g></svg>`
}

type Labels = Record<string, string>

export function metrics(servers: Server[], hosts: { name: string; host: Host | null }[], version: string): string {
  const lines: string[] = []
  const quote = (labels: Labels) =>
    Object.entries(labels)
      .map(([key, value]) => `${key}="${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`)
      .join(',')
  const put = (name: string, help: string, rows: [labels: Labels, value: number | null][]) => {
    lines.push(`# HELP headland_${name} ${help}`, `# TYPE headland_${name} gauge`)
    for (const [labels, value] of rows) if (value !== null) lines.push(`headland_${name}{${quote(labels)}} ${value}`)
  }
  const each = (of: (server: Server) => number | null) =>
    servers.map((server): [Labels, number | null] => [
      { server: server.id, name: server.name, software: server.software, version: server.version, node: server.node?.name ?? '' },
      of(server),
    ])
  const every = (of: (host: Host) => number) =>
    hosts.flatMap(({ name, host }): [Labels, number][] => (host ? [[{ node: name }, of(host)]] : []))
  put('info', 'Version of the panel', [[{ version }, 1]])
  put(
    'server_up',
    '1 while the server is running',
    each(({ state }) => (state === 'running' ? 1 : 0)),
  )
  put(
    'server_players',
    'Players online',
    each(({ online }) => online.length),
  )
  put(
    'server_slots',
    'Most players allowed',
    each(({ slots }) => slots),
  )
  put(
    'server_tick_milliseconds',
    'Average tick time',
    each(({ tick }) => tick),
  )
  put(
    'server_cpu_percent',
    'CPU use, 100 is one core',
    each(({ cpu }) => cpu),
  )
  put(
    'server_memory_bytes',
    'Memory in use',
    each(({ used }) => used),
  )
  put(
    'server_memory_limit_bytes',
    'Memory limit',
    each(({ memory }) => memory * 1024 * 1024),
  )
  put(
    'host_memory_bytes',
    'Memory of the machine',
    every(({ memory }) => memory),
  )
  put(
    'host_memory_used_bytes',
    'Memory in use on the machine',
    every(({ used }) => used),
  )
  put(
    'host_disk_bytes',
    'Disk space of the machine',
    every(({ disk }) => disk),
  )
  put(
    'host_disk_used_bytes',
    'Disk space in use on the machine',
    every(({ diskUsed }) => diskUsed),
  )
  return `${lines.join('\n')}\n`
}
