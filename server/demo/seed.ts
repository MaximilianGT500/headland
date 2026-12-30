import { mkdir, utimes, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Game } from '../../shared/contests.ts'
import { DISCORD_USUAL, type DiscordInfo } from '../../shared/discord.ts'
import { m } from '../../shared/speech.ts'
import { centered, faded } from '../../shared/stage.ts'
import type { Hono } from 'hono'
import type { BackupsState, EventKind, Job, Server, ServerDetail, Verdict } from '../../shared/types.ts'
import type { Env } from '../kit.ts'
import type { Panel } from '../panel.ts'
import { age, coresOf, createLot, DAY, HOUR, lastRestart, loadOf, memoryShareOf, MINUTE, NAP, ONLINE } from './past.ts'
import { BOT_TOKEN, type FakeDiscord } from './discord.ts'
import { acquaint, seedGate, seedNews } from './gate.ts'
import { idOf, PEOPLE, savePerson, type Person } from './people.ts'
import { either } from './words.ts'
import { createWorld } from './world.ts'

const SLOT = 30_000
const GB = 1024 ** 3
const PHONE = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36'
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0'
const PASSWORD = 'nur-eine-demo'
const REBUILD = either('Vor dem Umbau', 'Before the rebuild')
const NIGHTLY = either('Nachts sichern', 'Back up at night')
const SUNDAYS = either('Sonntags aktualisieren', 'Update on Sundays')
const GREETING = either('Begrüßung', 'Greeting')

const PERMISSIONS = either(
  `# Gruppen und Rechte
standard: gast
gruppen:
  gast:
    rechte: [bauen.nein, chat.lesen]
  freunde:
    erbt: gast
    rechte: [bauen.ja, chat.schreiben, wege.setzen]
  leitung:
    erbt: freunde
    rechte: ['*']
speicher:
  art: mariadb
  adresse: datenbank:3306
`,
  `# Groups and permissions
default: guest
groups:
  guest:
    permissions: [build.no, chat.read]
  friends:
    inherits: guest
    permissions: [build.yes, chat.write, marks.set]
  leads:
    inherits: friends
    permissions: ['*']
storage:
  kind: mariadb
  address: datenbank:3306
`,
)
const LAND = `# ${either('Wie viel Land jemand schützen darf', 'How much land someone may protect')}
land:
  # ${either('Blöcke, die es zum ersten Besuch gibt', 'Blocks you get on your first visit')}
  start: 100
  # ${either('Blöcke, die mit jeder gespielten Stunde dazukommen', 'Blocks added for every hour played')}
  # Range: 0 ~ 500
  per-hour: 60
  # ${either('Mehr kann niemand ansammeln', 'Nobody can collect more than this')}
  limit: 20000
tool:
  # ${either('Damit steckst du die Ecken ab', 'Used to mark the corners')}
  # Values: golden_shovel, stick, feather
  item: golden_shovel
  particles: true
protect:
  # ${either('Tiere auf einem Grundstück kann nur schlagen, wem es gehört', 'Animals on a plot can only be hit by the owner')}
  animals: true
  fire: true
  # ${either('Gemeint sind Creeper, TNT und Betten im Nether', 'Creepers, TNT and beds in the Nether')}
  explosions: true
  # ${either('Diese Blöcke darf trotzdem jeder benutzen', 'Everyone may still use these blocks')}
  except:
    - oak_door
    - lever
    - ender_chest
messages:
  enter: '${either('&7Du bist jetzt bei &a%name%', '&7You are now at &a%name%')}'
  leave: '${either('&7Dieses Land gehört niemandem', '&7Nobody owns this land')}'
`
const MARKS = either('plugins/Wegpunkte/wege.json', 'plugins/Waymarks/marks.json')
const marksWith = (harbour: number) =>
  `${JSON.stringify(
    [
      { name: either('Brunnen', 'Well'), x: 8, z: 8, [either('von', 'by')]: 'Emi' },
      { name: either('Mühle', 'Mill'), x: 74, z: -63, [either('von', 'by')]: 'Lea' },
      { name: either('Hafen', 'Harbour'), x: harbour, z: 12, [either('von', 'by')]: 'Mia' },
    ],
    null,
    2,
  )}\n`

const FILES: Record<string, string> = {
  [either('plugins/Rechtebuch/config.yml', 'plugins/Rulebook/config.yml')]: PERMISSIONS,
  [either('plugins/Grundstück/config.yml', 'plugins/Plotkeeper/config.yml')]: LAND,
  [MARKS]: marksWith(118),
  [either('plugins/Blockwächter/config.yml', 'plugins/Blockwatcher/config.yml')]: either(
    `aufbewahren-tage: 60
mitschreiben:
  - block
  - truhe
  - tuer
`,
    `keep-days: 60
record:
  - block
  - chest
  - door
`,
  ),
  'bukkit.yml': `settings:
  allow-end: true
  warn-on-overload: true
spawn-limits:
  monsters: 50
  animals: 8
`,
}

const PAST: [player: Person | null, kind: EventKind, text: string][] = [
  ['Emi', 'advancement', either('Stein der Weisen', 'A Stone at Last')],
  ['Mia', 'death', 'was blown up by Creeper'],
  ['Lea', 'chat', either('Der Hafen ist fertig', 'The harbour is finished')],
  ['Emily', 'chat', either('Sieht richtig gut aus', 'Looks really good')],
  ['Lea', 'advancement', either('Schau mal, wer da kommt', 'Look Who Is Here')],
  ['Emi', 'command', '/time set day'],
  ['Emily', 'death', 'fell from a high place'],
  ['Mia', 'advancement', either('Diamanten!', 'Diamonds!')],
]

export interface Seed {
  survival: string
  creative: string
  town: string
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

export async function seedDemo(
  panel: Panel,
  app: Hono<Env>,
  node: { address: string; port: number; join: (secret: string) => Promise<Panel> },
  discord: FakeDiscord,
) {
  const { config, db, servers } = panel
  let cookie = ''
  const api = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await app.request(`/api/${path}`, {
      method,
      headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie
    const answer = (await response.json()) as T & { error?: string }
    if (!response.ok) throw new Error(`${method} ${path}: ${answer.error}`)
    return answer
  }
  const until = async (id: string, ...states: string[]) => {
    for (let count = 0; count < 1200; count++) {
      const server = await api<ServerDetail>('GET', `servers/${id}`)
      if (states.includes(server.state) && !server.task) return server
      await pause(50)
    }
    throw new Error(`${id} wird nicht fertig`)
  }
  const finished = async ({ job }: { job: Job | null }) => {
    for (let count = 0; job && count < 1200; count++) {
      const found = panel.jobs.find(job.id)
      if (found?.state === 'failed') throw new Error(JSON.stringify(found.error))
      if (found && found.state !== 'running') return
      await pause(25)
    }
  }
  const make = async (name: string, wish: object) => {
    const { id } = await api<{ id: string }>('POST', 'servers', {
      name,
      software: 'paper',
      version: '26.4.1',
      memory: 4096,
      port: servers.nextPort(),
      eula: true,
      start: false,
      whitelist: false,
      ...wish,
    })
    await until(id, 'stopped', 'broken')
    return id
  }
  const rememberHosts = async (now: number, cellar: string) => {
    const host = await panel.stats.host('')
    const wave = (at: number, shift: number) => (Math.sin(((at / HOUR + shift) / 24) * 2 * Math.PI) + 1) / 2
    db.tx(() => {
      for (let step = (30 * DAY) / (20 * MINUTE); step >= 0; step--) {
        const at = now - step * 20 * MINUTE
        for (const [node, shift, size] of [
          ['', 9, 1],
          [cellar, 13, 0.6],
        ] as const) {
          const busy = wave(at, shift) * size + (((step * 7919) % 97) / 97) * 0.12
          const down = node !== '' && at > now - 11.6 * DAY && at < now - 11.4 * DAY
          panel.hosts.note(
            node,
            down
              ? null
              : {
                  ...host,
                  cpu: 0.06 + busy * 0.4,
                  used: host.memory * size * (0.26 + busy * 0.2),
                  reserved: (at > now - 7 * HOUR ? 11 : 19) * GB * size,
                },
            at,
          )
        }
      }
    })
  }
  const adjust = async (id: string, patch: object) => {
    const { settings } = await api<ServerDetail>('GET', `servers/${id}`)
    await api('PUT', `servers/${id}`, { ...settings, ...patch })
  }
  const write = async (id: string, path: string, content: string | Buffer) => {
    const target = join(servers.folderOf(id), path)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, content)
  }
  const lists = async (id: string) => {
    const all = PEOPLE.map((name) => ({ uuid: idOf(name), name }))
    await write(id, 'whitelist.json', JSON.stringify(all))
    await write(id, 'ops.json', JSON.stringify([{ ...all[0], level: 4, bypassesPlayerLimit: false }]))
    await write(id, 'banned-players.json', '[]')
    await write(id, 'banned-ips.json', '[]')
    await write(id, 'usercache.json', JSON.stringify(all.map((entry) => ({ ...entry, expiresOn: '2030-01-01 12:00:00 +0000' }))))
  }

  await api('POST', 'setup', { code: panel.auth.setupCode(), name: 'Emi', password: PASSWORD })
  await api('PUT', 'settings', { address: 'mc.example.com' })

  const survival = await make('Survival', { memory: 6144, whitelist: true, seed: '77' })
  const town = await make(either('Zahnradstadt', 'Cogtown'), {
    pack: { source: 'modrinth', project: 'Pack0022', release: 'Pa22V1xx' },
    memory: 8192,
  })
  await mkdir(join(panel.config.folders.run, town), { recursive: true })
  await writeFile(
    join(panel.config.folders.run, town, 'suche.json'),
    JSON.stringify({
      at: Date.now() - 9 * HOUR,
      kind: 'updates',
      files: [
        {
          path: `mods/${either('rucksack', 'knapsack')}-1.2.4.jar`,
          name: either('Rucksack', 'Knapsack'),
          number: '1.3.0',
          group: 0,
          problem: {
            title: m`Der Server hat sich unerwartet beendet`,
            text: m`Er endete mit Code ${1}.`,
            line: "Caused by: java.lang.NoSuchMethodError: 'void net.minecraft.world.Container.startOpen(net.minecraft.world.entity.player.Player)'",
          },
        },
      ],
      rest: 1,
      solved: true,
      runs: 4,
      seconds: 214,
    } satisfies Verdict),
  )
  const creative = await make(either('Kreativ', 'Creative'), { software: 'purpur', memory: 4096 })
  await make(either('Altes Haus', 'Old house'), { software: 'vanilla', version: '1.20.1', memory: 2048 })
  const network = await make(either('Netzwerk', 'Network'), { software: 'velocity', version: '3.5.1', memory: 1024 })

  await createWorld(77)(join(servers.folderOf(survival), 'world'), 'world', 20)
  await createWorld(5)(join(servers.folderOf(creative), 'world'), 'world', 8)
  for (const name of PEOPLE) await savePerson(join(servers.folderOf(survival), 'world'), name)
  await savePerson(join(servers.folderOf(creative), 'world'), 'Emi')
  for (const id of [survival, creative]) await lists(id)

  for (const project of ['Grun0011', 'Wegp0013', 'Waec0015'])
    await finished(await api('POST', `servers/${survival}/content`, { source: 'modrinth', project, release: null }))
  await finished(await api('POST', `servers/${survival}/content`, { source: 'modrinth', project: 'Rech0012', release: 'RechV1xx' }))
  for (const [path, content] of Object.entries(FILES)) await write(survival, path, content)
  await adjust(survival, {
    group: either('Freunde', 'Friends'),
    listed: 'names',
    extraPorts: [{ port: 19132, protocol: 'udp', note: 'Bedrock' }],
    buttons: [{ label: either('Heilen', 'Heal'), command: 'effect give {player} minecraft:instant_health' }],
    macros: [
      { label: either('Tag und Sonne', 'Day and sun'), commands: 'time set day\nweather clear' },
      { label: either('Nacht', 'Night'), commands: 'time set night' },
      { label: either('Drops aufräumen', 'Clear drops'), commands: 'kill @e[type=item]' },
    ],
    replies: [
      {
        word: '!discord',
        answer: either('Unser Discord: https://discord.example.com', 'Our Discord: https://discord.example.com'),
        command: '',
        to: 'one',
        pause: 10,
      },
      {
        word: '!spawn',
        answer: either('Gute Reise, {player}', 'Safe travels, {player}'),
        command: 'tp {player} 8 69 8',
        to: 'one',
        pause: 30,
      },
    ],
    rewards: [
      {
        id: 'demo000001',
        hours: 10,
        again: false,
        command: 'give {player} minecraft:diamond 3',
        say: either('{player} spielt seit {hours} Stunden mit', '{player} has been playing for {hours} hours'),
      },
      { id: 'demo000002', hours: 1, again: true, command: 'give {player} minecraft:experience_bottle 8', say: '' },
    ],
    kits: [
      {
        id: 'demokit001',
        name: either('Start', 'Starter'),
        open: true,
        first: true,
        wait: 0,
        items: [
          { item: 'stone_sword', count: 1, name: '', charms: [] },
          { item: 'stone_pickaxe', count: 1, name: '', charms: [] },
          { item: 'bread', count: 16, name: '', charms: [] },
          { item: 'torch', count: 32, name: '', charms: [] },
        ],
      },
      {
        id: 'demokit002',
        name: 'Nether',
        open: true,
        first: false,
        wait: 168,
        items: [
          {
            item: 'golden_helmet',
            count: 1,
            name: either('Schweinefreund', 'Friend of Pigs'),
            charms: [
              { id: 'fire_protection', level: 4 },
              { id: 'unbreaking', level: 3 },
            ],
          },
          { item: 'obsidian', count: 14, name: '', charms: [] },
          { item: 'flint_and_steel', count: 1, name: '', charms: [] },
        ],
      },
    ],
    scores: { side: ['time', 'mined', 'way'], seconds: 30, tab: 'health', under: null },
    post: true,
    page: {
      on: true,
      slug: 'survival',
      text: either(
        '# Was ist das hier\nWir bauen seit dem Sommer an einem Dorf mit Hafen. Kein PvP, dafür viel Zeit.\n\n# Regeln\n- Fremde Häuser bleiben stehen\n- Löcher von Creepern bitte wieder zumachen\n- Redstone-Uhren ausschalten, wenn du gehst',
        '# What this is\nSince the summer we have been building a village with a harbour. No PvP, plenty of time.\n\n# Rules\n- Other people’s houses stay standing\n- Please fill in creeper holes\n- Switch off redstone clocks when you leave',
      ),
      map: true,
      places: true,
      requests: true,
      question: either('Woher kennst du uns?', 'How did you hear about us?'),
    },
  })
  for (const { days, weekday, hour, ...date } of [
    {
      weekday: 0,
      days: 0,
      hour: 19,
      minutes: 180,
      weekly: true,
      remind: true,
      wake: false,
      title: either('Bauabend am Hafen', 'Building night at the harbour'),
      text: either('Wir ziehen die Kaimauer bis zum Leuchtturm.', 'We extend the quay to the lighthouse.'),
    },
    {
      weekday: null,
      days: 4,
      hour: 20,
      minutes: 120,
      weekly: false,
      remind: true,
      wake: true,
      title: either('Drachenkampf', 'Dragon fight'),
      text: either(
        'Treffpunkt am Portal im Steinbruch. Bringt Betten und Pfeile mit.',
        'Meet at the portal in the quarry. Bring beds and arrows.',
      ),
    },
    {
      weekday: null,
      days: -6,
      hour: 18,
      minutes: 60,
      weekly: false,
      remind: true,
      wake: false,
      title: either('Rundgang durch das Dorf', 'Tour of the village'),
      text: '',
    },
  ]) {
    const at = new Date()
    at.setHours(hour, 0, 0, 0)
    at.setDate(at.getDate() + (weekday === null ? days : (weekday - at.getDay() + 7) % 7 || 7))
    await api('POST', `servers/${survival}/meeting/dates`, { ...date, at: at.getTime() })
  }
  const friday = new Date()
  friday.setHours(20, 0, 0, 0)
  friday.setDate(friday.getDate() + ((5 - friday.getDay() + 7) % 7 || 7))
  await api('POST', `servers/${survival}/meeting/dates`, {
    title: either('Monsterjagd', 'Monster hunt'),
    text: '',
    at: friday.getTime(),
    minutes: 45,
    weekly: true,
    remind: true,
    wake: true,
    game: { kind: 'mobs', what: '', prizes: ['demokit002'], everyone: 'demokit001' },
  })
  for (const [name, text] of [
    ['Lea_B', either('Emily hat mir den Leuchtturm gezeigt', 'Emily showed me the lighthouse')],
    [
      'Emily_K',
      either('Ich spiele mit Mia Handball. Am liebsten baue ich Häfen.', 'I play handball with Mia. I like building harbours best.'),
    ],
  ] as const)
    await api('POST', 'public/survival/requests', { name, text })
  await api('PUT', `servers/${survival}/properties`, {
    motd: `${centered(faded('Survival', ['#ffd23f', '#ff7a18'], '§l'))}\n${centered(either('§7Bauen, handeln, Zeit haben', '§7Build, trade, take your time'))}`,
  })
  for (const [title, color, x, z] of [
    [either('Dorfplatz', 'Village square'), '#d9b01c', 8, 8],
    [either('Steinbruch', 'Quarry'), '#8f73ff', -118, -74],
    [either('Bootssteg', 'Jetty'), '#2f81f7', 74, 21],
    [either('Aussicht', 'Lookout'), '#e5484d', 186, 199],
  ] as const)
    await api('POST', `servers/${survival}/places`, { title, color, world: 'world', dimension: 'minecraft:overworld', x, y: null, z })
  for (const [days, question, options, votes] of [
    [
      2,
      either('Welche Karte als Nächstes?', 'Which map next?'),
      [either('Insel', 'Island'), either('Berge', 'Mountains'), either('Wüste', 'Desert')],
      [3, 1, 0],
    ],
    [
      9,
      either('Freitag oder Samstag spielen?', 'Play on Friday or Saturday?'),
      [either('Freitag', 'Friday'), either('Samstag', 'Saturday')],
      [1, 3],
    ],
  ] as const) {
    const at = Date.now() - days * DAY - 3 * HOUR
    db.run(
      'INSERT INTO polls (server_id, at, record) VALUES (?, ?, ?)',
      survival,
      at,
      JSON.stringify({ question, options, votes, startedAt: at, endsAt: at + 5 * MINUTE, over: true }),
    )
  }
  await finished(await api('POST', `servers/${town}/voice`))
  await adjust(town, {
    group: either('Freunde', 'Friends'),
    sleep: NAP / MINUTE,
    page: {
      on: true,
      slug: either('zahnradstadt', 'cogtown'),
      text: either(
        'Eine Stadt, in der sich alles dreht. Neue bekommen einen Platz am Bahnhof.',
        'A town where everything turns. Newcomers get a spot by the station.',
      ),
      map: false,
      places: false,
      requests: true,
      question: '',
      pack: true,
      packFolders: [],
    },
  })

  for (const [name, tables] of [
    [either('rechtebuch', 'rulebook'), either('gruppen spieler rechte', 'groups players permissions').split(' ')],
    [either('blockwaechter', 'blockwatcher'), [either('bloecke', 'blocks')]],
  ] as const) {
    await finished(await api('POST', `servers/${survival}/databases`, { name }))
    const sql = tables.map((table) => `CREATE TABLE ${table} (id INT, wert TEXT);\nINSERT INTO ${table} VALUES (1, 'a');\n`).join('')
    const file = join(config.folders.temp, `${name}.sql`)
    await mkdir(config.folders.temp, { recursive: true })
    await writeFile(file, sql + `-- ${'x'.repeat(name.length * 9000)}\n`)
    await panel.databases.load(survival, name, file).done
  }

  await api('POST', `servers/${survival}/tasks`, {
    name: NIGHTLY,
    on: true,
    trigger: { kind: 'cron', cron: '0 4 * * *' },
    steps: [{ kind: 'backup' }, { kind: 'restart', warn: 5 }],
  })
  await api('POST', `servers/${survival}/tasks`, {
    name: GREETING,
    on: true,
    trigger: { kind: 'event', event: 'join', minutes: 0 },
    steps: [{ kind: 'say', text: either('Willkommen, {player}', 'Welcome, {player}') }],
  })
  await api('POST', `servers/${survival}/tasks`, {
    name: SUNDAYS,
    on: true,
    trigger: { kind: 'cron', cron: '30 3 * * 0' },
    steps: [{ kind: 'backup' }, { kind: 'update' }, { kind: 'restart', warn: 10 }],
  })
  await api('POST', 'settings/hooks', {
    name: either('Kanal für Neues', 'News channel'),
    kind: 'discord',
    target: 'https://discord.com/api/webhooks/1234/beispiel',
    token: '',
    board: false,
    events: ['start', 'crash', 'join', 'backup'],
    servers: [],
  })
  await befriend(discord, api, survival)
  await api('PUT', 'settings/ai/services', {
    kind: 'custom',
    title: either('Beispiel-KI', 'Sample AI'),
    url: 'https://ki.example/v1',
    key: '',
    model: { id: 'beispiel', title: either('nur in der Demo', 'only in the demo') },
  })
  const { id: helpers } = await api<{ id: string }>('POST', 'roles', {
    name: either('Moderation', 'Moderation'),
    rights: ['people', 'audit'],
    every: 'moderate',
  })
  const { id: mia } = await api<{ id: string }>('POST', 'users', {
    name: 'Mia',
    password: PASSWORD,
    admin: false,
    role: helpers,
    note: either('Kümmert sich um neue Leute', 'Looks after newcomers'),
    servers: [
      { id: survival, level: 'moderate' },
      { id: creative, level: 'manage' },
    ],
  })
  const { id: lea } = await api<{ id: string }>('POST', 'users', {
    name: 'Lea',
    password: PASSWORD,
    admin: false,
    servers: [{ id: survival, level: 'view', areas: ['worlds', 'backups'] }],
  })
  const { id: emily } = await api<{ id: string }>('POST', 'users', {
    name: 'Emily',
    password: PASSWORD,
    admin: false,
    quota: { servers: 2, memory: 6144 },
    servers: [],
  })
  await api('PUT', `servers/${creative}/owner`, { user: emily })
  await api('PUT', 'main', { name: either('Dachboden', 'Attic'), place: either('Zu Hause', 'At home'), open: true, paused: false, cap: 0 })

  const { id: cellar, secret } = await api<{ id: string; secret: string }>('POST', 'nodes', {
    name: either('Keller', 'Cellar'),
    address: node.address,
    port: node.port,
    players: 'node.example.com',
    place: either('Bei Mia', "At Mia's"),
    cap: 16 * 1024,
  })
  const cellarPanel = await node.join(secret)
  for (let count = 0; count < 200 && !panel.nodes.find(cellar).up; count++) await pause(50)
  const far = await make(either('Testwelt', 'Test world'), { node: cellar, software: 'fabric', memory: 3072, port: 26565 })

  const now = Date.now()
  for (const [index, [user, agent]] of (
    [
      [mia, PHONE],
      [mia, DESKTOP],
      [lea, DESKTOP],
      [emily, PHONE],
    ] as const
  ).entries())
    db.run(
      'INSERT INTO sessions (hash, user_id, created_at, seen_at, ip, agent) VALUES (?, ?, ?, ?, ?, ?)',
      `demo${index}`.padEnd(64, '0'),
      user,
      now - (index + 2) * DAY,
      now - (index * 9 + 1) * 7 * MINUTE,
      `203.0.113.${20 + index}`,
      agent,
    )
  db.run('UPDATE users SET created_at = ? WHERE admin = 1', now - 124 * DAY)
  db.run("UPDATE sessions SET agent = ?, ip = '203.0.113.7', created_at = ? WHERE agent = ''", DESKTOP, now - 9 * DAY)
  for (const [index, user] of [mia, lea, emily].entries())
    db.run(
      'UPDATE users SET seen_at = ?, created_at = ? WHERE id = ?',
      now - (index * 9 + 1) * 7 * MINUTE,
      now - (40 - index * 9) * DAY,
      user,
    )
  db.run('UPDATE users SET totp = ? WHERE admin = 1 OR id = ?', 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', mia)
  const [template] = (await api<Server[]>('GET', 'servers')).filter(({ name }) => name === 'Survival')
  await api('POST', 'templates', {
    name: either('Überleben mit Freunden', 'Survival with friends'),
    text: either('Paper mit den Plugins, die sich bewährt haben', 'Paper with the plugins that have proven themselves'),
    server: template!.id,
  })
  db.writeSetting('entries', [
    {
      kind: 'discord',
      title: 'Discord',
      issuer: '',
      client: '1180000000000000000',
      secret: 'demo',
      join: true,
      role: null,
      quota: { servers: 1, memory: 4096 },
    },
  ])
  const first = db.get<{ id: string }>('SELECT id FROM users WHERE admin = 1')!.id
  for (const [index, name] of [either('Laptop', 'Laptop'), either('Handy', 'Phone')].entries())
    db.run(
      "INSERT INTO passkeys (id, user_id, name, key, alg, counter, created_at, used_at) VALUES (?, ?, ?, '', -7, 0, ?, ?)",
      `demo${index}`,
      first,
      name,
      now - (30 - index * 12) * DAY,
      now - (index * 5 + 2) * 60 * MINUTE,
    )
  db.run(
    'INSERT INTO bonds (entry, subject, user_id, name, created_at, used_at) VALUES (?, ?, ?, ?, ?, ?)',
    'discord',
    '1',
    lea,
    'lea.baut',
    now - 6 * DAY,
    now - 7 * MINUTE,
  )
  rememberQuestions(panel, first, now)
  await rememberHosts(now, cellar)
  for (const id of [survival, town, creative, network]) await age(servers.folderOf(id), now)
  await age(cellarPanel.servers.folderOf(far), now)
  for (const [index, [days, note]] of (
    [
      [6, REBUILD],
      [3, ''],
      [2, ''],
      [1, ''],
      [0, ''],
    ] as const
  ).entries()) {
    const land = join(servers.folderOf(survival), 'world')
    await createWorld(77, index + 1)(land, 'world', 20, now - days * DAY, ['overworld'])
    await age(join(land, 'dimensions/minecraft/overworld/region'), now - days * DAY)
    await write(survival, MARKS, marksWith(118 - days))
    const edited = new Date(now - days * DAY - 19 * HOUR)
    await utimes(join(servers.folderOf(survival), MARKS), edited, edited)
    await finished(await api('POST', `servers/${survival}/backups`, { note }))
    const [latest] = (await api<BackupsState>('GET', `servers/${survival}/backups`)).backups
    const at = days === 6 ? now - 6 * DAY - 5 * HOUR : new Date(now - days * DAY).setHours(4, 0, 12)
    db.run('UPDATE backups SET at = ?, reason = ? WHERE id = ?', Math.min(at, now - 20 * MINUTE), note ? 'manual' : 'task', latest!.id)
  }

  for (const id of [survival, creative, network, town, far]) await api('POST', `servers/${id}/power`, { action: 'start' })
  for (const id of [survival, creative, network, town, far]) await until(id, 'running')
  servers.need(town).then = 'sleep'
  servers.send(town, 'demo-rest')
  await until(town, 'sleeping')
  for (const { server, name, minutes } of ONLINE) servers.send(server === 'survival' ? survival : creative, `demo-join ${name} ${minutes}`)
  await pause(300)
  for (const { units } of [servers, cellarPanel.servers])
    for (const unit of units.values()) if (unit.state === 'running') unit.startedAt = lastRestart(now)

  remember(panel, survival, creative, now)
  backdate(cellarPanel, now)
  db.run("UPDATE events SET at = ? WHERE server_id = ? AND kind = 'stop'", lastRestart(now) + NAP, town)
  lookBack(panel, now)
  panel.tasks.load(survival)
  await api('POST', `servers/${survival}/content/check`, {})
  await compete(panel, survival, now)
  acquaint(panel, [creative, town, network], now)
  acquaint(cellarPanel, [far], now)
  await seedGate(panel, api, survival, creative, now)
  seedNews(panel, survival, creative, now)
}

async function compete({ db, contests, servers }: Panel, survival: string, now: number) {
  const past = (
    days: number,
    title: string,
    minutes: number,
    game: Pick<Game, 'kind' | 'what'>,
    what: string,
    values: [(typeof PEOPLE)[number], number][],
  ) => {
    const startedAt = new Date(now - days * DAY).setHours(20, 0, 0, 0)
    const record = {
      title,
      minutes,
      game: { ...game, prizes: ['demokit002'], everyone: '' },
      startedAt,
      endsAt: startedAt + minutes * MINUTE,
      ranks: values.map(([name, value]) => ({ uuid: idOf(name), name, value })),
      what,
      since: 0,
      due: [],
    }
    db.run(
      'INSERT INTO contests (id, server_id, at, record, state) VALUES (?, ?, ?, ?, ?)',
      `demowett${days}`,
      survival,
      startedAt,
      JSON.stringify(record),
      'over',
    )
  }
  past(
    9,
    either('Diamantenrausch', 'Diamond rush'),
    60,
    { kind: 'mine', what: 'deepslate_diamond_ore' },
    either('Tiefenschiefer-Diamanterz', 'Deepslate Diamond Ore'),
    [
      ['Mia', 17],
      ['Emi', 12],
      ['Emily', 12],
      ['Lea', 5],
    ],
  )
  past(16, either('Wettfliegen', 'Flying race'), 30, { kind: 'fly', what: '' }, '', [
    ['Emily', 18_240],
    ['Lea', 15_310],
    ['Emi', 9870],
  ])
  await contests.begin(
    survival,
    {
      title: either('Wettfischen', 'Fishing contest'),
      minutes: 30,
      game: { kind: 'fish', what: '', prizes: ['demokit002'], everyone: '' },
    },
    { id: 'demo', at: now - 11 * MINUTE },
  )
  for (const [name, fish] of [
    ['Lea', 7],
    ['Emi', 5],
    ['Mia', 2],
  ])
    servers.send(survival, `teststat ${name} minecraft.custom:minecraft.fish_caught ${fish}`)
  await contests.step(survival)
}

async function befriend(
  discord: FakeDiscord,
  api: <T = unknown>(method: string, path: string, body?: unknown) => Promise<T>,
  survival: string,
) {
  const guild = discord.guild(either('Dorfplatz', 'Village square'), {
    roles: either('Spieler Baumeister Moderation', 'Players Builders Moderation').split(' '),
    channels: either('allgemein minecraft status baupläne', 'general minecraft status blueprints').split(' '),
  })
  await api('PUT', 'discord', { token: BOT_TOKEN })
  for (let count = 0; count < 200; count++) {
    if ((await api<DiscordInfo>('GET', 'discord')).guilds.length > 0) break
    await pause(20)
  }
  await api('PUT', `discord/links/${survival}`, {
    guild: guild.id,
    channel: discord.channel(guild, 'minecraft'),
    chat: true,
    events: DISCORD_USUAL,
    board: discord.channel(guild, 'status'),
    crew: [discord.role(guild, 'Moderation')],
    players: [discord.role(guild, either('Spieler', 'Players'))],
    chiefs: [],
  })
}

function rememberQuestions({ ai }: Panel, user: string, now: number) {
  const lot = createLot(2612)
  for (let day = 24; day > 0; day--) {
    const asks = Math.floor(lot() * 6)
    if (asks === 0) continue
    ai.count(
      user,
      'demo',
      { asks, input: asks * (9000 + Math.floor(lot() * 14_000)), output: asks * (350 + Math.floor(lot() * 500)) },
      now - day * DAY,
    )
  }
}

function backdate({ db }: Panel, now: number) {
  for (const { id, kind, player } of db.all<{ id: number; kind: string; player: string }>(
    "SELECT * FROM events WHERE kind IN ('start', 'join')",
  )) {
    const minutes = ONLINE.find(({ name }) => name === player)?.minutes ?? 0
    db.run('UPDATE events SET at = ? WHERE id = ?', kind === 'start' ? lastRestart(now) + 3000 : now - minutes * MINUTE, id)
  }
  for (const { name, minutes } of ONLINE)
    db.run('UPDATE visits SET joined_at = ? WHERE uuid = ? AND left_at IS NULL', now - minutes * MINUTE, idOf(name))
}

function lookBack({ db }: Panel, now: number) {
  const lot = createLot(815)
  const sunday = new Date(now)
  sunday.setDate(sunday.getDate() - (sunday.getDay() || 7))
  for (const [name, at] of [
    [NIGHTLY, lastRestart(now) - 80_000],
    [SUNDAYS, sunday.setHours(3, 30, 0, 0)],
    [GREETING, now - Math.min(...ONLINE.filter(({ server }) => server === 'survival').map(({ minutes }) => minutes)) * MINUTE],
  ] as const)
    db.run("UPDATE tasks SET ran_at = ? WHERE json_extract(record, '$.name') = ?", at, name)
  db.run('UPDATE databases SET created_at = ?', now - 58 * DAY)
  db.run("DELETE FROM audit WHERE action LIKE '%Gestartet%' OR (action LIKE '%Backup angelegt%' AND detail NOT LIKE ?)", `%${REBUILD}%`)
  let at = now - 26 * MINUTE
  for (const { id } of db.all<{ id: number }>('SELECT id FROM audit ORDER BY id DESC')) {
    db.run('UPDATE audit SET at = ? WHERE id = ?', Math.round(at), id)
    at -= (0.2 + lot() ** 3 * 60) * HOUR
  }
}

function remember(panel: Panel, survival: string, creative: string, now: number) {
  const { db } = panel
  backdate(panel, now)
  for (const [index, { id }] of db.all<{ id: string }>('SELECT id FROM requests ORDER BY at DESC').entries())
    db.run('UPDATE requests SET at = ? WHERE id = ?', Math.round(now - (3 + index * 19) * HOUR), id)
  for (const [index, [name, kind, by, days, text]] of (
    [
      [
        'Mia',
        'note',
        'Emi',
        31,
        either('Kümmert sich um den Hafen, darf die Kräne umbauen', 'Looks after the harbour, may rebuild the cranes'),
      ],
      ['Lea', 'warn', 'Mia', 12, either('Bitte keine Creeper ins Dorf locken', 'Please do not lure creepers into the village')],
      ['Lea', 'note', 'Emi', 11, either('Haben wir geklärt, war ein Versehen', 'We sorted it out, it was an accident')],
      ['Emily', 'kick', 'Mia', 4, either('Verbindung hing', 'Connection was stuck')],
    ] as const
  ).entries())
    db.run(
      'INSERT INTO remarks (id, server_id, uuid, name, kind, text, by_name, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      `demo${index}`,
      survival,
      idOf(name),
      name,
      kind,
      text,
      by,
      now - days * DAY - index * HOUR,
    )
  const random = createLot(4711)
  const visits: [from: number, until: number][] = ONLINE.filter(({ server }) => server === 'survival').map(({ minutes }) => [
    now - minutes * MINUTE,
    Infinity,
  ])
  db.tx(() => {
    for (const [index, name] of PEOPLE.entries()) {
      let seconds = 0
      for (let day = 40; day > 0; day--) {
        if (random() < 0.25 + index * 0.1) continue
        const begin = new Date(now - day * DAY).setHours(17 + Math.floor(random() * 4), Math.floor(random() * 60), 0)
        const end = Math.round(begin + (0.6 + random() * 2.6) * HOUR)
        seconds += Math.round((end - begin) / 1000)
        visits.push([begin, end])
        db.run('INSERT INTO visits (server_id, uuid, joined_at, left_at) VALUES (?, ?, ?, ?)', survival, idOf(name), begin, end)
      }
      db.run(
        `INSERT INTO players (server_id, uuid, name, first_at, last_at, seconds, ip) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (server_id, uuid) DO UPDATE SET first_at = excluded.first_at, seconds = excluded.seconds`,
        survival,
        idOf(name),
        name,
        now - (120 - index * 9) * DAY,
        now - (index + 1) * HOUR,
        seconds,
        `203.0.113.${11 + index}`,
      )
    }
    const live = db.all<{ id: number }>('SELECT id FROM events ORDER BY id').map(({ id }) => id)
    for (const id of live.toReversed()) db.run('UPDATE events SET id = ? WHERE id = ?', id + 1000, id)
    for (let index = 0; index < 90; index++) {
      const [player, kind, text] = PAST[index % PAST.length]!
      db.run(
        'INSERT INTO events (id, server_id, at, kind, player, text) VALUES (?, ?, ?, ?, ?, ?)',
        index + 1,
        survival,
        Math.round(now - (90 - index) * 47 * MINUTE - random() * 20 * MINUTE),
        kind,
        player,
        text,
      )
    }
    for (const [id, limit] of [
      [survival, 6144],
      [creative, 4096],
    ] as const)
      for (let at = Math.floor((now - 14 * DAY) / SLOT) * SLOT; at < now - MINUTE; at += at < now - DAY ? 10 * MINUTE : SLOT) {
        const players = id === survival ? visits.filter(([from, until]) => from <= at && at < until).length : at > now - 33 * MINUTE ? 1 : 0
        const tick = loadOf(players) + Math.sin(at / (3 * HOUR)) * 1.5 + random() * 1.8 + (random() < 0.004 ? 28 : 0)
        db.run(
          'INSERT OR IGNORE INTO metrics (server_id, at, cpu, used, tick, players) VALUES (?, ?, ?, ?, ?, ?)',
          id,
          at,
          Math.round(coresOf(tick) * 1000) / 10,
          Math.round(limit * 1024 * 1024 * memoryShareOf(tick)),
          Math.round(tick * 100) / 100,
          players,
        )
      }
  })
}
