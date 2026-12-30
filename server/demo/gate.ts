import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type GateAct, type GateRules, type HowIn, NO_GATE } from '../../shared/gate.ts'
import { BELL_USUAL } from '../../shared/news.ts'
import type { NotifyEvent } from '../../shared/types.ts'
import type { Panel } from '../panel.ts'
import { DAY, HOUR, MINUTE } from './past.ts'
import { idOf, PEOPLE } from './people.ts'
import { meet } from './services.ts'
import { either } from './words.ts'

type Api = <T = unknown>(method: string, path: string, body?: unknown) => Promise<T>

const FRIENDS = either('Freunde von Emily', 'Friends of Emily')
const WEEKEND = either('Wochenende bei uns', 'Weekend with us')
const PARTY = either('Sommerfest', 'Summer party')
const TABLET = '.Mia_Tablet'
const RULES = either(
  '1. Fremde Häuser bleiben stehen, wie sie sind.\n2. Kein PvP, außer beide wollen.\n3. Redstone-Uhren ausschalten, wenn du gehst.',
  '1. Other people’s houses stay the way they are.\n2. No PvP unless both agree.\n3. Switch off redstone clocks when you leave.',
)

const GATE_RULES: GateRules = {
  ...NO_GATE,
  idle: { on: true, hours: 336, fresh: 72, spare: 200, warn: 24, back: true },
  friends: { on: true, each: 3, after: 5, stay: 0 },
  places: 10,
  text: RULES,
}

interface Guest {
  name: string
  how: HowIn
  by: string
  since: number
  last: number | null
  hours: number
  until?: number
  kept?: boolean
  away?: number
  note?: string
}

const GUESTS: Guest[] = [
  { name: 'Emi', how: 'game', by: '', since: 124 * DAY, last: 0, hours: 0 },
  { name: 'Mia', how: 'panel', by: 'Emi', since: 118 * DAY, last: 0, hours: 0 },
  { name: 'Lea', how: 'friend', by: 'Mia', since: 97 * DAY, last: 0, hours: 0 },
  { name: 'Emily', how: 'request', by: 'Emi', since: 90 * DAY, last: 0, hours: 0 },
  { name: TABLET, how: 'key', by: FRIENDS, since: 21 * DAY, last: 3 * DAY, hours: 9 },
  { name: 'Mia_H', how: 'key', by: WEEKEND, since: 20 * HOUR, last: 16 * HOUR, hours: 3, until: 52 * HOUR },
  { name: 'Emily_S', how: 'discord', by: 'Emily', since: 62 * DAY, last: 12 * DAY + 7 * HOUR, hours: 26 },
  { name: 'Emi_02', how: 'friend', by: 'Emily', since: 2 * DAY + 3 * HOUR, last: null, hours: 0 },
  {
    name: 'Lea_M',
    how: 'panel',
    by: 'Mia',
    since: 80 * DAY,
    last: 41 * DAY,
    hours: 38,
    kept: true,
    note: either('Spielt nur in den Ferien', 'Only plays during the holidays'),
  },
  { name: 'Lea_K', how: 'key', by: PARTY, since: 71 * DAY, last: 19 * DAY, hours: 14, away: 9 * DAY },
]

const STORY: [ago: number, what: GateAct, name: string, how: HowIn | null, by: string][] = [
  [80 * DAY, 'in', 'Lea_M', 'panel', 'Mia'],
  [71 * DAY, 'in', 'Lea_K', 'key', PARTY],
  [70 * DAY, 'in', 'Emi_Bau', 'key', PARTY],
  [62 * DAY, 'in', 'Emily_S', 'discord', 'Emily'],
  [58 * DAY, 'in', 'Lea_Alt', 'request', 'Mia'],
  [33 * DAY, 'open', '', null, 'Emi'],
  [33 * DAY - 2 * HOUR, 'in', 'Mia_Neu', 'door', ''],
  [33 * DAY - 4 * HOUR, 'shut', '', null, ''],
  [30 * DAY, 'out', 'Mia_Neu', null, 'Emi'],
  [21 * DAY, 'in', TABLET, 'key', FRIENDS],
  [19 * DAY, 'idle', 'Lea_Alt', null, ''],
  [11 * DAY, 'idle', 'Emi_Bau', null, ''],
  [2 * DAY + 3 * HOUR, 'in', 'Emi_02', 'friend', 'Emily'],
  [26 * HOUR, 'wait', 'Emily_R', 'key', FRIENDS],
  [20 * HOUR, 'in', 'Mia_H', 'key', WEEKEND],
]

const uuidOf = (name: string) => (name === TABLET ? '00000000-0000-0000-0009-01f64c1b7a32' : idOf(name))

export async function seedGate({ db, gate, servers }: Panel, api: Api, survival: string, creative: string, now: number) {
  for (const { name } of GUESTS) if (name !== TABLET) meet(name)
  for (const name of ['Lea_Alt', 'Emi_Bau', 'Emily_R', 'Emi_K', 'Lea_B', 'Emily_K', 'Mia_Neu']) meet(name)
  await writeFile(
    join(servers.folderOf(survival), 'whitelist.json'),
    JSON.stringify(GUESTS.map(({ name }) => ({ uuid: uuidOf(name), name }))),
  )
  await api('PUT', `servers/${survival}/gate/rules`, GATE_RULES)
  await gate.state(survival)
  const usual = { uses: 0, until: null, stay: 0, name: '', kit: '', commands: '' }
  const made: Record<string, string> = {}
  for (const wish of [
    { ...usual, title: PARTY, code: either('SOMMER-2026', 'SUMMER-2026'), servers: [survival], uses: 3 },
    {
      ...usual,
      title: FRIENDS,
      code: either('HAFEN-2026', 'HARBOUR-2026'),
      servers: [survival],
      uses: 10,
      kit: either('Start', 'Starter'),
    },
    { ...usual, title: WEEKEND, code: either('WOCHENENDE', 'WEEKEND-2026'), servers: [survival, creative], until: now + 5 * DAY, stay: 72 },
    { ...usual, title: either('Für Lea_B', 'For Lea_B'), code: 'K7QF-2MXD-9RTA', servers: [survival], uses: 1, name: 'Lea_B' },
  ]) {
    const [key] = await api<{ id: string }[]>('POST', `servers/${survival}/keys`, { ...wish, count: 1 })
    made[wish.title] = key!.id
  }
  db.tx(() => {
    db.run('DELETE FROM gatelog')
    for (const [ago, what, name, how, by] of STORY)
      db.run(
        'INSERT INTO gatelog (server_id, at, what, name, how, by_name) VALUES (?, ?, ?, ?, ?, ?)',
        survival,
        now - ago,
        what,
        name,
        how,
        by,
      )
    for (const { name, how, by, since, last, hours, until, kept, away, note } of GUESTS) {
      db.run(
        `UPDATE guests SET how = ?, by_name = ?, at = ?, seen = ?, until = ?, kept = ?, away = ?, note = ? WHERE server_id = ? AND uuid = ?`,
        how,
        by,
        now - since,
        now - (last ?? since),
        until ? now + until : null,
        kept ? 1 : 0,
        away ? now + away : null,
        note ?? '',
        survival,
        uuidOf(name),
      )
      if (last && !(PEOPLE as readonly string[]).includes(name))
        db.run(
          'INSERT OR IGNORE INTO players (server_id, uuid, name, first_at, last_at, seconds) VALUES (?, ?, ?, ?, ?, ?)',
          survival,
          uuidOf(name),
          name,
          now - since,
          now - last,
          hours * 3600,
        )
    }
    for (const [title, name, ago, way] of [
      [PARTY, 'Emily', 72 * DAY, 'web'],
      [PARTY, 'Lea_K', 71 * DAY, 'web'],
      [PARTY, 'Emi_Bau', 70 * DAY, 'web'],
      [FRIENDS, TABLET, 21 * DAY, 'web'],
      [FRIENDS, 'Emily_R', 26 * HOUR, 'web'],
      [WEEKEND, 'Mia_H', 20 * HOUR, 'discord'],
    ] as const)
      db.run('INSERT INTO keyuses (key_id, uuid, name, at, way) VALUES (?, ?, ?, ?, ?)', made[title]!, uuidOf(name), name, now - ago, way)
    for (const [title, days] of [
      [PARTY, 74],
      [FRIENDS, 22],
      [WEEKEND, 1],
    ] as const)
      db.run('UPDATE gatekeys SET at = ? WHERE id = ?', now - days * DAY, made[title]!)
    for (const [name, count, first, last] of [
      ['Emi_K', 3, 50 * MINUTE, 12 * MINUTE],
      ['Lea_Alt', 1, 5 * HOUR, 5 * HOUR],
    ] as const)
      db.run(
        'INSERT INTO knocks (server_id, name, uuid, count, first_at, last_at) VALUES (?, ?, ?, ?, ?, ?)',
        survival,
        name,
        uuidOf(name),
        count,
        now - first,
        now - last,
      )
    db.run(
      'INSERT INTO queue (id, server_id, name, how, by_name, at, wish) VALUES (?, ?, ?, ?, ?, ?, ?)',
      'demoplatz1',
      survival,
      'Emily_R',
      'key',
      FRIENDS,
      now - 26 * HOUR,
      JSON.stringify({ until: null, gift: null }),
    )
  })
}

export function seedNews({ db, news }: Panel, survival: string, creative: string, now: number) {
  const names = new Map(db.all<{ id: string; name: string }>('SELECT id, name FROM servers').map(({ id, name }) => [id, name]))
  const asked = db.all<{ ref: string; title: string; text: string; server_id: string }>(
    "SELECT ref, title, text, server_id FROM news WHERE event = 'request' ORDER BY id DESC",
  )
  const items: [
    ago: number,
    event: NotifyEvent,
    server: string | null,
    title: string,
    text: string,
    player: string | null,
    ref: string | null,
  ][] = [
    [
      9 * DAY,
      'node',
      null,
      either('Keller ist nicht erreichbar', 'Cellar cannot be reached'),
      either('Seit einer Minute keine Antwort.', 'No answer for a minute.'),
      null,
      null,
    ],
    [9 * DAY - 40 * MINUTE, 'node', null, either('Keller ist wieder da', 'Cellar is back'), '', null, null],
    [
      4 * DAY,
      'crash',
      creative,
      either('Kreativ ist abgestürzt', 'Creative has crashed'),
      either('Zu wenig RAM. Der Server hat mehr gebraucht, als er bekommt.', 'Not enough RAM. The server needed more than it gets.'),
      null,
      null,
    ],
    [
      2 * DAY + 3 * HOUR,
      'gate',
      survival,
      either('Emily hat Emi_02 eingeladen', 'Emily has invited Emi_02'),
      either('Emi_02 steht jetzt auf der Whitelist.', 'Emi_02 is now on the whitelist.'),
      'Emily',
      null,
    ],
    [
      26 * HOUR,
      'gate',
      survival,
      either('Emily_R wartet auf einen Platz', 'Emily_R is waiting for a place'),
      either('Auf der Whitelist sind alle 10 Plätze vergeben.', 'All 10 places on the whitelist are taken.'),
      'Emily_R',
      null,
    ],
    ...asked.map(({ ref, title, text, server_id }, index): (typeof items)[number] => [
      (3 + index * 19) * HOUR,
      'request',
      server_id,
      title,
      text,
      null,
      ref,
    ]),
    [16 * HOUR, 'newcomer', survival, either('Mia_H ist zum ersten Mal da', 'Mia_H is here for the first time'), '', 'Mia_H', null],
    [
      9 * HOUR,
      'update',
      survival,
      either('2 Updates für Survival', '2 updates for Survival'),
      either('Mods und Plugins haben neue Versionen.', 'Mods and plugins have new versions.'),
      null,
      null,
    ],
    [
      5 * HOUR,
      'knock',
      survival,
      either('Lea_Alt wollte auf Survival', 'Lea_Alt tried to join Survival'),
      either('Steht aber nicht auf der Whitelist.', 'But is not on the whitelist.'),
      'Lea_Alt',
      'Lea_Alt',
    ],
    [
      12 * MINUTE,
      'knock',
      survival,
      either('Emi_K wollte auf Survival', 'Emi_K tried to join Survival'),
      either('Steht aber nicht auf der Whitelist.', 'But is not on the whitelist.'),
      'Emi_K',
      'Emi_K',
    ],
  ]
  db.tx(() => {
    db.run('DELETE FROM news')
    for (const [ago, event, server, title, text, player, ref] of items.toSorted(([one], [other]) => other - one))
      db.run(
        'INSERT INTO news (at, event, server_id, server_name, title, text, player, face, ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        now - ago,
        event,
        server,
        server && names.get(server)!,
        title,
        text,
        player,
        player && uuidOf(player),
        ref,
      )
  })
  const { user, last } = db.get<{ user: string; last: number }>(
    'SELECT (SELECT id FROM users WHERE admin = 1) AS user, (SELECT max(id) FROM news) AS last',
  )!
  news.forget(user)
  db.writeSetting(`bell:${user}`, { events: BELL_USUAL, servers: [], toasts: true, seen: last - 3 })
}

export function acquaint({ db }: Panel, servers: string[], now: number) {
  db.tx(() => {
    for (const server of servers)
      for (const [index, name] of PEOPLE.entries()) {
        const joined = now - (24 - index * 2) * DAY
        const left = joined + (index + 1) * 25 * MINUTE
        db.run(
          `INSERT INTO players (server_id, uuid, name, first_at, last_at, seconds) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (server_id, uuid) DO UPDATE SET first_at = excluded.first_at`,
          server,
          idOf(name),
          name,
          joined,
          left,
          (left - joined) / 1000,
        )
        db.run('INSERT INTO visits (server_id, uuid, joined_at, left_at) VALUES (?, ?, ?, ?)', server, idOf(name), joined, left)
      }
  })
}
