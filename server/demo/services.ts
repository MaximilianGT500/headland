import { createCipheriv, createHash } from 'node:crypto'
import { encodePng } from '../png.ts'
import { clientJar } from './art.ts'
import { createFakeDiscord, type FakeDiscord } from './discord.ts'
import { GOALS, linesOf, REGISTRIES, TRAITS } from './game.ts'
import { zipParts, type Packing } from '../zip.ts'
import { createMinds, type Brain, type Minds } from './minds.ts'
import { either } from './words.ts'

type Kind = 'mod' | 'plugin' | 'modpack' | 'datapack'
type Channel = 'release' | 'beta' | 'alpha'

interface FakeProject {
  id: string
  curse?: number
  slug: string
  title: string
  text: string
  author: string
  downloads: number
  kind: Kind
  environment: string
  days: number
  hidden?: boolean
}

interface FakeVersion {
  id: string
  curse?: number
  project: string
  number: string
  channel: Channel
  loaders: string[]
  games: string[]
  needs: string[]
  days: number
  file: { name: string; data: Buffer }
  blocked?: boolean
}

export interface Call {
  method: string
  url: string
  body: unknown
}

const DAY = 24 * 60 * 60 * 1000
const NEWEST = '26.4.1'
const GAMES = [
  ['26.4.1', 'release', 25],
  ['26.4', 'release', 25],
  ['26.4-rc-1', 'snapshot', 25],
  ['26.3', 'release', 25],
  ['26.2.2', 'release', 25],
  ['26.1.1', 'release', 25],
  ['1.21.11', 'release', 21],
  ['1.21.1', 'release', 21],
  ['1.20.1', 'release', 17],
  ['1.16.5', 'release', 8],
  ['1.12.2', 'release', 8],
] as const
const ENVIRONMENTS = new Set([
  'client_and_server',
  'client_only',
  'client_only_server_optional',
  'singleplayer_only',
  'server_only',
  'server_only_client_optional',
  'dedicated_server_only',
  'client_or_server',
  'client_or_server_prefers_both',
  'unknown',
])

const literal = (children: Record<string, unknown> = {}, executable = false) => ({
  type: 'literal',
  children,
  ...(executable ? { executable } : {}),
})
const argument = (type: string, children: Record<string, unknown> = {}) => ({
  type: 'argument',
  argument: { type },
  executable: true,
  children,
})
export const RULES: Record<string, boolean | number> = {
  advance_time: true,
  advance_weather: true,
  fall_damage: true,
  keep_inventory: false,
  mob_griefing: true,
  players_sleeping_percentage: 100,
  pvp: true,
  random_tick_speed: 3,
  show_death_messages: true,
  spawn_phantoms: true,
}
const COMMANDS = {
  type: 'root',
  children: {
    gamerule: literal(
      Object.fromEntries(
        Object.entries(RULES).map(([name, value]) => [
          `minecraft:${name}`,
          literal({ value: argument(typeof value === 'boolean' ? 'brigadier:bool' : 'brigadier:integer') }, true),
        ]),
      ),
    ),
    give: literal({ targets: argument('minecraft:entity', { item: argument('minecraft:item_stack') }) }),
    time: literal({ set: literal({ day: literal({}, true), night: literal({}, true) }), query: literal({ daytime: literal({}, true) }) }),
    whitelist: literal({ add: literal({ targets: argument('minecraft:game_profile') }), on: literal({}, true), off: literal({}, true) }),
  },
}

const hashes = new WeakMap<Buffer, Map<string, string>>()
function hash(kind: string, data: Buffer): string {
  const known = hashes.get(data) ?? new Map<string, string>()
  hashes.set(data, known)
  const found = known.get(kind) ?? createHash(kind).update(data).digest('hex')
  known.set(kind, found)
  return found
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const file = (data: Buffer, type = 'application/octet-stream') =>
  new Response(new Uint8Array(data), { headers: { 'content-type': type, 'content-length': String(data.length) } })
const at = (days: number) => new Date(Date.UTC(2026, 11, 25, 9, 12) - days * DAY).toISOString()

export async function zipOf(files: Iterable<Packing>): Promise<Buffer> {
  const parts: Buffer[] = []
  for await (const part of zipParts(files)) parts.push(part)
  return Buffer.concat(parts)
}

const filling = (seed: string, size: number) => {
  const key = createHash('sha256').update(seed).digest()
  return createCipheriv('aes-128-ctr', key.subarray(0, 16), key.subarray(16)).update(Buffer.alloc(size))
}

const jarOf = (name: string, content: unknown, size: number) => {
  const text = typeof content === 'string' ? content : JSON.stringify(content)
  return zipOf([
    { name, from: Buffer.from(text) },
    { name: 'inhalt.bin', from: filling(text, size) },
  ])
}

function icon(seed: string): Buffer {
  const side = 64
  const sum = createHash('sha256').update(seed).digest()
  const pixels = Buffer.alloc(side * side * 4)
  const tint = [90 + (sum[0]! % 120), 90 + (sum[1]! % 120), 90 + (sum[2]! % 120)]
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      const column = Math.min(7, Math.floor(x / 8))
      const row = Math.floor(y / 8)
      const lit = (sum[row]! >> Math.min(column, 7 - column)) & 1
      const target = (y * side + x) * 4
      for (let part = 0; part < 3; part++) pixels[target + part] = lit ? tint[part]! : Math.round(tint[part]! * 0.22)
      pixels[target + 3] = 255
    }
  return encodePng(pixels, side)
}

const SKINS: Record<string, [skin: number[], hair: number[], shirt: number[]]> = {
  Emi: [
    [240, 200, 170],
    [92, 58, 36],
    [70, 120, 160],
  ],
  Emily: [
    [222, 176, 140],
    [34, 30, 38],
    [160, 80, 90],
  ],
  Mia: [
    [250, 214, 190],
    [206, 160, 84],
    [84, 140, 96],
  ],
  Lea: [
    [170, 118, 86],
    [58, 32, 26],
    [200, 150, 70],
  ],
}

const COMPLEXIONS = [
  [240, 200, 170],
  [222, 176, 140],
  [250, 214, 190],
  [150, 104, 78],
  [196, 146, 108],
]
const HAIRS = [
  [44, 36, 34],
  [122, 74, 40],
  [210, 176, 108],
  [92, 58, 36],
  [150, 60, 38],
]
const SHIRTS = [
  [70, 120, 160],
  [94, 138, 82],
  [150, 90, 150],
  [190, 98, 62],
  [92, 100, 116],
]
const GAMERTAGS: Record<string, string> = { 'Mia Tablet': '01f64c1b7a32', EmiAmHandy: '01f6aa10b2c4' }
const met = new Set(Object.keys(SKINS))
export const meet = (name: string) => void met.add(name)

export function skinOf(name: string): Buffer {
  const lot = createHash('md5').update(name).digest()
  const [skin, hair, shirt] = SKINS[name] ?? [COMPLEXIONS, HAIRS, SHIRTS].map((all, index) => all[lot[index]! % all.length]!)
  const side = 64
  const pixels = Buffer.alloc(side * side * 4)
  const dot = (x: number, y: number, color: number[]) => pixels.set([...color, 255], (y * side + x) * 4)
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      const framed = y < 2 || (y < 6 && (x === 0 || x === 7))
      const eye = y === 4 && (x === 1 || x === 2 || x === 5 || x === 6)
      dot(
        8 + x,
        8 + y,
        framed ? hair! : eye ? (x === 1 || x === 6 ? [245, 245, 245] : [48, 62, 96]) : y === 6 && x > 2 && x < 5 ? [190, 120, 110] : skin!,
      )
      dot(20 + x, 20 + y, shirt!)
    }
  return encodePng(pixels, side)
}

const uuidOf = (name: string) => {
  const sum = createHash('md5').update(`OfflinePlayer:${name}`).digest()
  sum[6] = (sum[6]! & 0x0f) | 0x40
  sum[8] = (sum[8]! & 0x3f) | 0x80
  return sum.toString('hex')
}

const MODS: [
  id: string,
  curse: number,
  slug: string,
  title: string,
  text: string,
  author: string,
  downloads: number,
  environment: string,
  days: number,
  needs: string[],
][] = [
  [
    'Flnk0001',
    910001,
    either('flinker', 'swifter'),
    either('Flinker', 'Swifter'),
    either(
      'Rechnet Wege, Physik und Kreaturen sparsamer, ohne das Spiel zu verändern.',
      'Computes paths, physics and creatures more sparingly without changing the game.',
    ),
    'Emi',
    4_812_377,
    'server_only_client_optional',
    3,
    [],
  ],
  [
    'Zahn0002',
    910002,
    either('zahnrad-api', 'cogwheel-api'),
    either('Zahnrad API', 'Cogwheel API'),
    either('Grundlage für Mods mit Maschinen, Wellen und Riemen.', 'Foundation for mods with machines, shafts and belts.'),
    'Mia',
    6_204_918,
    'client_and_server',
    9,
    [],
  ],
  [
    'Mueh0003',
    910003,
    either('muehlen-und-raeder', 'mills-and-wheels'),
    either('Mühlen und Räder', 'Mills and Wheels'),
    either(
      'Wasserräder, Windmühlen und Förderbänder, die deine Werkstatt antreiben.',
      'Waterwheels, windmills and conveyor belts that drive your workshop.',
    ),
    'Mia',
    3_377_140,
    'client_and_server',
    12,
    ['Zahn0002'],
  ],
  [
    'Wald0004',
    910004,
    either('weite-waelder', 'wide-woods'),
    either('Weite Wälder', 'Wide Woods'),
    either(
      'Sechzehn neue Waldbiome mit eigenen Bäumen, Pilzen und Tieren.',
      'Sixteen new forest biomes with their own trees, mushrooms and animals.',
    ),
    'Lea',
    2_118_466,
    'client_and_server',
    21,
    [],
  ],
  [
    'Ruck0005',
    910005,
    either('rucksack', 'knapsack'),
    either('Rucksack', 'Knapsack'),
    either('Rucksäcke in vier Größen, die auch nach dem Tod liegen bleiben.', 'Backpacks in four sizes that stay put even after you die.'),
    'Emily',
    1_940_283,
    'client_and_server',
    34,
    [],
  ],
  [
    'Himm0006',
    910006,
    either('schoener-himmel', 'lovely-sky'),
    either('Schöner Himmel', 'Lovely Sky'),
    either('Weichere Wolken und ein Sternenhimmel, der sich dreht.', 'Softer clouds and a starry sky that turns.'),
    'Lea',
    988_051,
    'client_only',
    17,
    [],
  ],
  [
    'Kart0007',
    910007,
    either('kartentisch', 'map-table'),
    either('Kartentisch', 'Map Table'),
    either(
      'Zeigt deine Umgebung als Karte in der Ecke. Der Server teilt Wegpunkte.',
      'Shows your surroundings as a map in the corner. The server shares waypoints.',
    ),
    'Emi',
    5_530_772,
    'client_only_server_optional',
    5,
    [],
  ],
  [
    'Late0008',
    910008,
    either('laternenpfad', 'lantern-path'),
    either('Laternenpfad', 'Lantern Path'),
    either('Stellt Laternen an Wegen auf, die oft jemand geht.', 'Puts up lanterns along paths that people often take.'),
    'Emily',
    141_906,
    'server_only',
    60,
    [],
  ],
]
const PLUGINS: typeof MODS = [
  [
    'Grun0011',
    920011,
    either('grundstueck', 'plotkeeper'),
    either('Grundstück', 'Plotkeeper'),
    either('Spieler schützen ihr Haus mit einer goldenen Schaufel.', 'Players protect their house with a golden shovel.'),
    'Mia',
    1_204_551,
    'dedicated_server_only',
    6,
    [],
  ],
  [
    'Rech0012',
    920012,
    either('rechtebuch', 'rulebook'),
    either('Rechtebuch', 'Rulebook'),
    either('Gruppen und Rechte, im Browser oder mit Befehlen.', 'Groups and permissions, in the browser or with commands.'),
    'Emi',
    3_911_208,
    'dedicated_server_only',
    2,
    [],
  ],
  [
    'Wegp0013',
    920013,
    either('wegpunkte', 'waymarks'),
    either('Wegpunkte', 'Waymarks'),
    either('Häuser, Warps und Anfragen zum Teleportieren.', 'Homes, warps and requests to teleport.'),
    'Lea',
    2_640_117,
    'dedicated_server_only',
    14,
    [],
  ],
  [
    'Lade0014',
    920014,
    either('kramladen', 'corner-shop'),
    either('Kramladen', 'Corner Shop'),
    either('Läden aus Truhen und Schildern. Braucht das Rechtebuch.', 'Shops made of chests and signs. Needs the Rulebook.'),
    'Emily',
    702_339,
    'dedicated_server_only',
    41,
    ['Rech0012'],
  ],
  [
    'Waec0015',
    920015,
    either('blockwaechter', 'blockwatcher'),
    either('Blockwächter', 'Blockwatcher'),
    either(
      'Schreibt mit, wer welchen Block gesetzt oder abgebaut hat, und macht es rückgängig.',
      'Records who placed or broke which block, and undoes it.',
    ),
    'Mia',
    1_877_930,
    'dedicated_server_only',
    11,
    [],
  ],
  ['Chnk0016', 920016, 'chunky', 'Chunky', 'Erzeugt Chunks im Voraus.', 'Emi', 2_005_006, 'dedicated_server_only', 8, []],
]
const PACKS: typeof MODS = [
  [
    'Pack0021',
    930021,
    either('waldleben', 'forest-life'),
    either('Waldleben', 'Forest Life'),
    either(
      'Hütten, Tiere und lange Wanderungen. Ruhig und gut für schwache Rechner.',
      'Huts, animals and long walks. Quiet and kind to weak machines.',
    ),
    'Lea',
    486_120,
    'client_and_server',
    4,
    [],
  ],
  [
    'Pack0022',
    930022,
    either('zahnradstadt', 'cogtown'),
    either('Zahnradstadt', 'Cogtown'),
    either(
      'Von der ersten Mühle bis zur Fabrik, mit Zügen und über hundert Aufgaben.',
      'From the first mill to the factory, with trains and over a hundred quests.',
    ),
    'Mia',
    1_377_904,
    'client_and_server',
    19,
    [],
  ],
  [
    'Pack0023',
    930023,
    either('nebelmoor', 'misty-moor'),
    either('Nebelmoor', 'Misty Moor'),
    either('Düstere Sümpfe, Geister und ein Dorf, das deine Hilfe braucht.', 'Gloomy swamps, ghosts and a village that needs your help.'),
    'Emi',
    912_446,
    'client_and_server',
    10,
    [],
  ],
  [
    'Pack0024',
    930024,
    either('kleine-werkstatt', 'small-workshop'),
    either('Kleine Werkstatt', 'Small Workshop'),
    either('Wenige Mods, die gut zusammenpassen. Startet schnell.', 'A few mods that go well together. Starts quickly.'),
    'Emily',
    268_310,
    'client_and_server',
    2,
    [],
  ],
  [
    'Pack0025',
    930025,
    either('himmelsinseln', 'sky-islands'),
    either('Himmelsinseln', 'Sky Islands'),
    either('Du beginnst auf einer kleinen Insel und baust dir den Rest dazu.', 'You begin on a small island and build the rest yourself.'),
    'Mia',
    2_240_118,
    'client_and_server',
    33,
    [],
  ],
  [
    'Pack0026',
    930026,
    either('alte-zeit', 'olden-days'),
    either('Alte Zeit', 'Olden Days'),
    either('Bauernhof, Handwerk und Jahreszeiten, ganz ohne Maschinen.', 'Farming, crafts and seasons, entirely without machines.'),
    'Lea',
    731_905,
    'client_and_server',
    47,
    [],
  ],
]

const DATAPACKS: typeof MODS = [
  [
    'Data0031',
    940031,
    either('mehr-rezepte', 'more-recipes'),
    either('Mehr Rezepte', 'More Recipes'),
    either(
      'Treppen zurück in Blöcke, Leder aus verrottetem Fleisch und anderes Praktisches.',
      'Stairs back into blocks, leather from rotten flesh and other handy things.',
    ),
    'Emily',
    311_402,
    'server_only',
    25,
    [],
  ],
]

export interface Services {
  discord: FakeDiscord
  fetch: typeof fetch
  calls: Call[]
  received: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[]
  posts: { id: string; body: Record<string, unknown> }[]
  versions: FakeVersion[]
  slowDiscord: number
  shyGeyser: boolean
  minds: Minds
  post?: (url: URL, body: Buffer, headers: Headers) => Response
}

const VOICE = '9eGKb6K1'
const NEARBY = either('Wer nah bei dir steht, den hörst du.', 'You hear those who stand close to you.')
const realFetch = globalThis.fetch

export async function createServices({
  server: given = null as Buffer | null,
  games = GAMES as readonly (readonly [string, string, number])[],
  curseKey = 'schluessel-von-curseforge',
  commands = COMMANDS as unknown,
  weight = 1,
  brain = (() => [{ text: 'Hier ist alles in Ordnung.' }]) as Brain,
  everyone = false,
} = {}): Promise<Services> {
  const discord = createFakeDiscord()
  const server = given ?? (await zipOf([{ name: 'version.json', from: Buffer.from('{"id":"26.4.1","java_version":25}') }]))
  const calls: Call[] = []
  const received: Services['received'] = []
  const posts: Services['posts'] = []
  const projects: FakeProject[] = (
    [
      ['mod', MODS],
      ['plugin', PLUGINS],
      ['modpack', PACKS],
      ['datapack', DATAPACKS],
    ] as [Kind, typeof MODS][]
  ).flatMap(([kind, list]) =>
    list.map(([id, curse, slug, title, text, author, downloads, environment, days]) => ({
      id,
      curse,
      slug,
      title,
      text,
      author,
      downloads,
      kind,
      environment,
      days,
    })),
  )
  projects.push({
    id: VOICE,
    slug: 'simple-voice-chat',
    title: 'Simple Voice Chat',
    text: either('Überträgt Stimmen im Spiel.', 'Carries voices in the game.'),
    author: 'example',
    downloads: 1,
    kind: 'mod',
    environment: 'client_and_server',
    days: 9,
    hidden: true,
  })
  const projectOf = (id: string) => projects.find((entry) => entry.id === id || entry.slug === id)
  const versions: FakeVersion[] = []
  const releases = games.filter(([, type]) => type === 'release').map(([id]) => id)

  for (const [id, curse, slug, title, text, , , environment, days, needs] of MODS)
    for (const [step, [number, channel]] of (
      [
        ['1.3.0', 'release'],
        ['1.2.4', 'release'],
        ['1.4.0-beta.1', 'beta'],
      ] as [string, Channel][]
    ).entries()) {
      const modId = slug.replaceAll('-', '_')
      const content = {
        schemaVersion: 1,
        id: modId,
        version: number,
        name: title,
        description: text,
        environment: environment === 'client_only' ? 'client' : '*',
        depends: {
          fabricloader: '>=0.18',
          minecraft: '*',
          ...Object.fromEntries(needs.map((need) => [projectOf(need)!.slug.replaceAll('-', '_'), '*'])),
        },
      }
      versions.push({
        id: `${id.slice(0, 4)}V${step}xx`,
        curse: curse * 10 + step,
        project: id,
        number,
        channel,
        loaders: ['fabric', 'quilt', 'neoforge'],
        games: releases,
        needs,
        days: days + (step === 1 ? 40 : 0) - (step === 2 ? 1 : 0),
        file: {
          name: `${slug}-${number}.jar`,
          data: await jarOf('fabric.mod.json', content, weight * (3000 + ((curse * 7919) % 9000) + step * 911)),
        },
        ...(id === 'Ruck0005' ? { blocked: true } : {}),
      })
    }
  for (const [id, curse, slug, title, text, , , , days, needs] of PLUGINS)
    for (const [step, number] of ['5.2.1', '5.1.0'].entries()) {
      const depend = needs.length > 0 ? `depend: [${needs.map((need) => projectOf(need)!.title).join(', ')}]\n` : ''
      versions.push({
        id: `${id.slice(0, 4)}V${step}xx`,
        curse: curse * 10 + step,
        project: id,
        number,
        channel: 'release',
        loaders: ['paper', 'purpur', 'spigot', 'bukkit', ...(id === 'Rech0012' ? ['velocity', 'folia'] : [])],
        games: releases,
        needs,
        days: days + step * 50,
        file: {
          name: `${title}-${number}.jar`,
          data: await jarOf(
            'plugin.yml',
            `name: ${title}\nversion: '${number}'\nmain: example.${slug}\ndescription: ${text}\napi-version: '1.21'\n${depend}`,
            weight * (2000 + ((curse * 6007) % 4000) + step * 700),
          ),
        },
      })
    }
  for (const [id, curse, slug, title, , , , , days] of DATAPACKS)
    for (const [step, number] of ['2.0.0', '1.0.0'].entries())
      versions.push({
        id: `${id.slice(0, 4)}V${step}xx`,
        curse: curse * 10 + step,
        project: id,
        number,
        channel: 'release',
        loaders: ['datapack'],
        games: releases,
        needs: [],
        days: days + step * 40,
        file: {
          name: `${slug}-${number}.zip`,
          data: await zipOf([
            {
              name: 'pack.mcmeta',
              from: Buffer.from(JSON.stringify({ pack: { description: `${title} ${number}`, min_format: 90, max_format: 120 } })),
            },
          ]),
        },
      })

  for (const [step, loaders] of [
    ['paper', 'purpur', 'spigot', 'bukkit', 'folia'],
    ['fabric', 'quilt', 'neoforge', 'forge'],
  ].entries()) {
    const plugin = step === 0
    versions.push({
      id: `${VOICE.slice(0, 4)}V${step}xx`,
      project: VOICE,
      number: `${plugin ? 'bukkit' : 'fabric'}-2.6.0`,
      channel: 'release',
      loaders,
      games: releases,
      needs: [],
      days: 9 + step,
      file: {
        name: `voicechat-${plugin ? 'bukkit' : 'fabric'}-2.6.0.jar`,
        data: plugin
          ? await jarOf(
              'plugin.yml',
              `name: voicechat\nversion: '2.6.0'\nmain: example.voice\napi-version: '1.21'\ndescription: ${NEARBY}\n`,
              900,
            )
          : await jarOf(
              'fabric.mod.json',
              { schemaVersion: 1, id: 'voicechat', version: '2.6.0', name: 'Simple Voice Chat', description: NEARBY, environment: '*' },
              900,
            ),
      },
    })
  }

  const cdn = (version: FakeVersion) =>
    `https://cdn.modrinth.com/data/${version.project}/versions/${version.id}/${encodeURIComponent(version.file.name)}`
  const find = (project: string, number: string) => versions.find((entry) => entry.project === project && entry.number === number)!
  const packFile = (version: FakeVersion, side: 'required' | 'unsupported') => ({
    path: `mods/${version.file.name}`,
    hashes: { sha1: hash('sha1', version.file.data), sha512: hash('sha512', version.file.data) },
    env: { client: 'required', server: side },
    downloads: [cdn(version)],
    fileSize: version.file.data.length,
  })
  for (const [id, curse, slug, title, , , , , days] of PACKS)
    for (const [step, number] of ['2.1.0', '2.0.0'].entries()) {
      const mods = [
        packFile(find('Flnk0001', step === 0 ? '1.3.0' : '1.2.4'), 'required'),
        packFile(find('Wald0004', '1.3.0'), 'required'),
        packFile(find('Himm0006', '1.3.0'), 'unsupported'),
        ...(step === 0
          ? [packFile(find('Zahn0002', '1.3.0'), 'required'), packFile(find('Mueh0003', '1.3.0'), 'required')]
          : [packFile(find('Ruck0005', '1.2.4'), 'required')]),
      ]
      const index = {
        formatVersion: 1,
        game: 'minecraft',
        versionId: number,
        name: title,
        files: mods,
        dependencies: { minecraft: '26.4.1', 'fabric-loader': '0.19.3' },
      }
      versions.push({
        id: `${id.slice(0, 2)}${id.slice(-2)}V${step}xx`,
        curse: curse * 10 + step,
        project: id,
        number,
        channel: 'release',
        loaders: ['fabric'],
        games: ['26.4.1'],
        needs: [],
        days: days + step * 30,
        file: {
          name: `${slug}-${number}.mrpack`,
          data: await zipOf([
            { name: 'modrinth.index.json', from: Buffer.from(JSON.stringify(index)) },
            { name: 'overrides/config/weite_waelder.json', from: Buffer.from(JSON.stringify({ baeume: step === 0 ? 'dicht' : 'normal' })) },
            { name: 'overrides/config/flinker.properties', from: Buffer.from('kreaturen=true\n') },
            { name: 'server-overrides/server.properties', from: Buffer.from(`motd=${title}\nallow-flight=true\n`) },
          ]),
        },
      })
    }

  const newest = (list: FakeVersion[]) => list.toSorted((a, b) => a.days - b.days)
  const modrinthVersion = (version: FakeVersion) => ({
    id: version.id,
    project_id: version.project,
    author_id: 'Autor001',
    featured: false,
    name: `${projectOf(version.project)!.title} ${version.number}`,
    version_number: version.number,
    changelog: '',
    date_published: at(version.days),
    downloads: 100,
    version_type: version.channel,
    environment: projectOf(version.project)!.environment,
    files: [
      {
        hashes: { sha1: hash('sha1', version.file.data), sha512: hash('sha512', version.file.data) },
        url: cdn(version),
        filename: version.file.name,
        primary: true,
        size: version.file.data.length,
        file_type: null,
      },
    ],
    dependencies: version.needs.map((project) => ({ version_id: null, project_id: project, file_name: null, dependency_type: 'required' })),
    game_versions: version.games,
    loaders: version.loaders,
  })
  const modrinthProject = (project: FakeProject) => ({
    id: project.id,
    slug: project.slug,
    title: project.title,
    description: project.text,
    project_type: project.kind,
    client_side: project.environment.startsWith('server') || project.environment.startsWith('dedicated') ? 'unsupported' : 'required',
    server_side: project.environment === 'client_only' ? 'unsupported' : 'required',
    icon_url: `https://cdn.modrinth.com/data/${project.id}/icon.png`,
    downloads: project.downloads,
  })
  const byHash = (wanted: string) =>
    versions.find((version) => hash('sha1', version.file.data) === wanted || hash('sha512', version.file.data) === wanted)
  const bad = (description: string) => json({ error: 'invalid_input', description }, 400)

  const modrinth = (url: URL, body: Record<string, unknown> | null, agent: string): Response => {
    if (!agent || /^(?:node|undici|okhttp)/.test(agent)) return json({ error: 'forbidden', description: 'User-Agent' }, 403)
    const [, , first = '', second = '', third = ''] = url.pathname.split('/').map(decodeURIComponent)
    if (first === 'search') {
      const limit = Number(url.searchParams.get('limit') ?? 10)
      if (limit > 100) return bad('limit')
      if (!['relevance', 'downloads', 'follows', 'newest', 'updated'].includes(url.searchParams.get('index') ?? 'relevance'))
        return bad('index')
      const facets = JSON.parse(url.searchParams.get('facets') ?? '[]') as string[][]
      if (!facets.every((group) => Array.isArray(group) && group.every((entry) => /^[a-z_]+[:<>=!]/.test(entry)))) return bad('facets')
      const query = (url.searchParams.get('query') ?? '').toLowerCase()
      const found = projects
        .filter((project) => {
          const own = versions.filter((version) => version.project === project.id)
          const holds = (facet: string) => {
            const [key, value] = facet.split(':') as [string, string]
            if (key === 'all_project_types' || key === 'project_type') return project.kind === value
            if (key === 'categories') return own.some((version) => version.loaders.includes(value))
            if (key === 'versions') return own.some((version) => version.games.includes(value))
            if (key === 'environment') return ENVIRONMENTS.has(value) && project.environment === value
            return false
          }
          return (
            !project.hidden &&
            `${project.title} ${project.slug} ${project.text}`.toLowerCase().includes(query) &&
            facets.every((group) => group.some(holds))
          )
        })
        .sort((a, b) => (url.searchParams.get('index') === 'updated' ? a.days - b.days : b.downloads - a.downloads))
      const offset = Number(url.searchParams.get('offset') ?? 0)
      return json({
        hits: found.slice(offset, offset + limit).map((project) => ({
          ...modrinthProject(project),
          project_id: project.id,
          author: project.author,
          environment: [project.environment],
          date_modified: at(project.days),
        })),
        offset,
        limit,
        total_hits: found.length,
      })
    }
    if (first === 'projects') {
      const ids = JSON.parse(url.searchParams.get('ids') ?? 'null') as string[] | null
      return ids ? json(ids.flatMap((id) => projectOf(id) ?? []).map(modrinthProject)) : bad('ids')
    }
    if (first === 'project' && third === 'version') {
      const project = projectOf(second)
      if (!project) return json({ error: 'not_found' }, 404)
      const loaders = JSON.parse(url.searchParams.get('loaders') ?? 'null') as string[] | null
      const wanted = JSON.parse(url.searchParams.get('game_versions') ?? 'null') as string[] | null
      return json(
        newest(versions)
          .filter(
            (version) =>
              version.project === project.id &&
              (!loaders || version.loaders.some((loader) => loaders.includes(loader))) &&
              (!wanted || version.games.some((game) => wanted.includes(game))),
          )
          .map(modrinthVersion),
      )
    }
    if (first === 'version') {
      const version = versions.find((entry) => entry.id === second)
      return version ? json(modrinthVersion(version)) : json({ error: 'not_found' }, 404)
    }
    if (first === 'version_files') {
      const {
        hashes,
        algorithm,
        loaders,
        game_versions: wanted,
      } = (body ?? {}) as { hashes?: string[]; algorithm?: string; loaders?: string[]; game_versions?: string[] }
      if (!Array.isArray(hashes) || (algorithm !== 'sha1' && algorithm !== 'sha512')) return bad('hashes')
      if (second === 'update' && (!Array.isArray(loaders) || !Array.isArray(wanted))) return bad('loaders')
      return json(
        Object.fromEntries(
          hashes.flatMap((entry) => {
            const known = byHash(entry)
            if (!known) return []
            if (second !== 'update') return [[entry, modrinthVersion(known)]]
            const [latest] = newest(versions).filter(
              (version) =>
                version.project === known.project &&
                version.channel === 'release' &&
                version.loaders.some((loader) => loaders!.includes(loader)) &&
                version.games.some((game) => wanted!.includes(game)),
            )
            return latest ? [[entry, modrinthVersion(latest)]] : []
          }),
        ),
      )
    }
    return json({ error: 'not_found' }, 404)
  }

  const curseMod = (project: FakeProject) => ({
    id: project.curse,
    gameId: 432,
    name: project.title,
    slug: project.slug,
    links: { websiteUrl: `https://www.curseforge.com/minecraft/mc-mods/${project.slug}` },
    summary: project.text,
    downloadCount: project.downloads,
    classId: { mod: 6, plugin: 5, modpack: 4471, datapack: 6945 }[project.kind],
    authors: [{ id: 1, name: project.author }],
    logo: { thumbnailUrl: `https://media.forgecdn.net/avatars/${project.curse}.png`, url: '' },
    dateModified: at(project.days),
    allowModDistribution: project.id !== 'Ruck0005',
  })
  const curseFile = (version: FakeVersion) => ({
    id: version.curse,
    modId: projectOf(version.project)!.curse,
    displayName: version.file.name,
    fileName: version.file.name,
    releaseType: { release: 1, beta: 2, alpha: 3 }[version.channel],
    fileDate: at(version.days),
    fileLength: version.file.data.length,
    downloadUrl: version.blocked ? null : `https://edge.forgecdn.net/files/${version.curse}/${encodeURIComponent(version.file.name)}`,
    gameVersions: [
      ...version.games,
      ...version.loaders
        .map((loader) => ({ fabric: 'Fabric', quilt: 'Quilt', neoforge: 'NeoForge', forge: 'Forge' })[loader] ?? '')
        .filter(Boolean),
    ],
    hashes: [
      { value: hash('sha1', version.file.data), algo: 1 },
      { value: hash('md5', version.file.data), algo: 2 },
    ],
    dependencies: version.needs.map((need) => ({ modId: projectOf(need)!.curse, relationType: 3 })),
  })
  const curse = (url: URL, method: string, body: Record<string, unknown> | null, key: string | null): Response => {
    if (key !== curseKey) return new Response('Forbidden', { status: 403 })
    const path = url.pathname
    const number = (name: string, fallback: number) => Number(url.searchParams.get(name) ?? fallback)
    if (path === '/v1/categories') {
      if (url.searchParams.get('gameId') !== '432') return new Response('', { status: 400 })
      return json({
        data: [
          { id: 6, slug: 'mc-mods' },
          { id: 5, slug: 'bukkit-plugins' },
          { id: 4471, slug: 'modpacks' },
          { id: 6945, slug: 'data-packs' },
        ],
      })
    }
    if (path === '/v1/mods/search') {
      if (url.searchParams.get('gameId') !== '432' || number('pageSize', 50) > 50 || number('index', 0) + number('pageSize', 50) > 10_000)
        return new Response('', { status: 400 })
      if (url.searchParams.has('modLoaderType') && !url.searchParams.has('gameVersion')) return new Response('', { status: 400 })
      const query = (url.searchParams.get('searchFilter') ?? '').toLowerCase()
      const found = projects
        .filter(({ hidden }) => !hidden)
        .map(curseMod)
        .filter((mod) => mod.classId === number('classId', 0) && mod.name.toLowerCase().includes(query))
      const index = number('index', 0)
      return json({
        data: found.slice(index, index + number('pageSize', 50)),
        pagination: { index, pageSize: number('pageSize', 50), resultCount: found.length, totalCount: found.length },
      })
    }
    if (path === '/v1/mods' && method === 'POST') {
      const ids = (body as { modIds?: number[] }).modIds
      return Array.isArray(ids)
        ? json({ data: projects.filter(({ curse: id }) => ids.includes(id!)).map(curseMod) })
        : new Response('', { status: 400 })
    }
    if (path === '/v1/mods/files' && method === 'POST') {
      const ids = (body as { fileIds?: number[] }).fileIds
      return Array.isArray(ids) && ids.length > 0
        ? json({ data: versions.filter(({ curse: id }) => ids.includes(id!)).map(curseFile) })
        : new Response('', { status: 400 })
    }
    if (path === '/v1/fingerprints/432' && method === 'POST')
      return json({ data: { exactMatches: [], exactFingerprints: [], isCacheBuilt: true } })
    const [, mod, single] = /^\/v1\/mods\/(\d+)\/files(?:\/(\d+))?$/.exec(path) ?? []
    if (mod) {
      if (single) {
        const version = versions.find((entry) => entry.curse === Number(single) && projectOf(entry.project)!.curse === Number(mod))
        return version ? json({ data: curseFile(version) }) : new Response('', { status: 404 })
      }
      const own = newest(versions).filter((entry) => projectOf(entry.project)!.curse === Number(mod))
      return json({ data: own.map(curseFile), pagination: { index: 0, pageSize: 50, resultCount: own.length, totalCount: own.length } })
    }
    return new Response('', { status: 404 })
  }

  const installer = async (target: string) => {
    const { openZip } = await import('../zip.ts')
    const { mkdtemp, writeFile, rm } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const folder = await mkdtemp(join(tmpdir(), 'headland-'))
    const path = join(folder, 'server.jar')
    await writeFile(path, server)
    const zip = await openZip(path)
    try {
      const entries = await Promise.all(
        zip.entries.filter(({ name }) => !name.endsWith('/')).map(async (entry) => ({ name: entry.name, from: await zip.read(entry) })),
      )
      return await zipOf([...entries, { name: 'ziel.txt', from: Buffer.from(target) }])
    } finally {
      await zip.close()
      await rm(folder, { recursive: true })
    }
  }

  const paperVersions = (project: string) =>
    project === 'velocity' ? ['3.5.1', '3.5.0', '3.4.0'] : games.map(([id]) => id).filter((id) => id !== '26.4')
  const paper = (url: URL, agent: string): Response => {
    if (!/@|https?:\/\//.test(agent)) return json({ error: 'user_agent', message: 'User-Agent' }, 403)
    const [, , , project = '', , version = '', builds] = url.pathname.split('/')
    if (!['paper', 'folia', 'velocity'].includes(project)) return json({ error: 'project_not_found' }, 404)
    const list = paperVersions(project)
    if (!version) {
      const groups: Record<string, string[]> = {}
      for (const id of list) (groups[id.split(/[.-]/).slice(0, 2).join('.')] ??= []).push(id)
      return json({ project: { id: project, name: project }, versions: groups })
    }
    if (!list.includes(version)) return json({ error: 'version_not_found' }, 404)
    const entry = (id: number, channel: string) => ({
      id,
      time: at(id === 214 ? 2 : 1),
      channel,
      commits: [],
      downloads: {
        'server:default': {
          name: `${project}-${version}-${id}.jar`,
          checksums: { sha256: hash('sha256', server) },
          size: server.length,
          url: `https://fill-data.papermc.io/v1/objects/${hash('sha256', server)}/${project}-${version}-${id}.jar`,
        },
      },
    })
    if (builds) return json([entry(215, 'BETA'), entry(214, 'STABLE'), entry(213, 'STABLE')])
    const minimum = project === 'velocity' ? 21 : (games.find(([id]) => id === version)?.[2] ?? 21)
    return json({
      version: { id: version, support: { status: 'SUPPORTED' }, java: { version: { minimum }, flags: { recommended: [] } } },
      builds: [215, 214, 213],
    })
  }

  const xml = (list: string[]) =>
    `<metadata><versioning><versions>${list.map((entry) => `<version>${entry}</version>`).join('')}</versions></versioning></metadata>`

  const answer = async (url: URL, method: string, body: Record<string, unknown> | null, headers: Headers): Promise<Response> => {
    const agent = headers.get('user-agent') ?? ''
    const path = decodeURIComponent(url.pathname)
    switch (url.hostname) {
      case 'api.modrinth.com':
        return modrinth(url, body, agent)
      case 'cdn.modrinth.com': {
        const icons = /^\/data\/(\w+)\/icon\.png$/.exec(path)
        if (icons) return file(icon(icons[1]!), 'image/png')
        const version = versions.find((entry) => path === `/data/${entry.project}/versions/${entry.id}/${entry.file.name}`)
        return version ? file(version.file.data) : new Response('', { status: 404 })
      }
      case 'api.curseforge.com':
        return curse(url, method, body, headers.get('x-api-key'))
      case 'media.forgecdn.net':
        return file(icon(path), 'image/png')
      case 'edge.forgecdn.net': {
        const version = versions.find((entry) => entry.curse === Number(path.split('/')[2]))
        return version && !version.blocked ? file(version.file.data) : new Response('', { status: 403 })
      }
      case 'piston-meta.mojang.com': {
        if (path === '/mc/game/version_manifest_v2.json')
          return json({
            latest: { release: games.find(([, type]) => type === 'release')?.[0], snapshot: games[0]?.[0] },
            versions: games.map(([id, type], index) => ({
              id,
              type,
              url: `https://piston-meta.mojang.com/v1/packages/${id}.json`,
              time: at(index * 40),
              releaseTime: at(index * 40),
              sha1: '',
              complianceLevel: 1,
            })),
          })
        const id = /\/v1\/packages\/(.+)\.json$/.exec(path)?.[1]
        const game = games.find((entry) => entry[0] === id)
        const client = await clientJar()
        return game
          ? json({
              id,
              javaVersion: { component: 'java-runtime', majorVersion: game[2] },
              downloads: {
                client: {
                  sha1: hash('sha1', client),
                  size: client.length,
                  url: `https://piston-data.mojang.com/v1/objects/${hash('sha1', client)}/client.jar`,
                },
                server: {
                  sha1: hash('sha1', server),
                  size: server.length,
                  url: `https://piston-data.mojang.com/v1/objects/${hash('sha1', server)}/server.jar`,
                },
              },
            })
          : new Response('', { status: 404 })
      }
      case 'piston-data.mojang.com':
        return file(path.endsWith('/client.jar') ? await clientJar() : server)
      case 'fill-data.papermc.io':
        return file(server)
      case 'fill.papermc.io':
        return paper(url, agent)
      case 'api.purpurmc.org': {
        const [, , , version, build, download] = path.split('/')
        if (!version) return json({ project: 'purpur', versions: releases.toReversed() })
        if (!releases.includes(version as never)) return json({ error: 'not found' }, 404)
        if (download) return file(server)
        return json(
          build ? { build, md5: hash('md5', server), result: 'SUCCESS' } : { version, builds: { latest: '2611', all: ['2610', '2611'] } },
        )
      }
      case 'meta.fabricmc.net':
      case 'meta.quiltmc.org': {
        const quilt = url.hostname.includes('quilt')
        const [, , , what, game, , , , jar] = path.split('/')
        if (what === 'game') return json(games.map(([id, type]) => ({ version: id, stable: type === 'release' })))
        if (what === 'installer')
          return json([
            {
              url: `https://maven.quiltmc.org/repository/release/org/quiltmc/quilt-installer/0.13.1/quilt-installer-0.13.1.jar`,
              maven: '',
              version: quilt ? '0.13.1' : '1.2.0',
              stable: true,
            },
          ])
        if (what === 'loader' && jar === 'jar') return file(server)
        if (what === 'loader' && releases.includes(game as never))
          return json(
            (quilt ? ['0.30.1', '0.30.0-beta.2'] : ['0.19.3', '0.19.2', '0.18.6']).map((version, index) => ({
              loader: { separator: '.', build: 1, maven: '', version, ...(quilt ? {} : { stable: index === 0 }) },
            })),
          )
        return json([], what === 'loader' ? 200 : 404)
      }
      case 'maven.quiltmc.org':
        return file(await installer('quilt-server-launch.jar'))
      case 'files.minecraftforge.net':
        return json({ homepage: '', promos: { '26.4.1-latest': '66.0.4', '26.4.1-recommended': '66.0.1', '1.20.1-recommended': '47.4.0' } })
      case 'maven.minecraftforge.net': {
        if (path.endsWith('maven-metadata.xml'))
          return new Response(xml(['26.4.1-66.0.1', '26.4.1-66.0.4', '1.20.1-47.4.0', '1.12.2-14.23.5.2860']))
        const full = path.split('/').at(-2)
        return file(await installer(`libraries/net/minecraftforge/forge/${full}/unix_args.txt`))
      }
      case 'maven.neoforged.net': {
        if (path.endsWith('/neoforge/maven-metadata.xml'))
          return new Response(xml(['21.1.200', '21.1.215', '26.4.1.3', '26.4.1.7', '26.4.1.9-beta', '26.4.0.2']))
        if (path.endsWith('/forge/maven-metadata.xml')) return new Response(xml(['1.20.1-47.1.106']))
        const full = path.split('/').at(-2)
        return file(await installer(`libraries/net/neoforged/${path.includes('/neoforge/') ? 'neoforge' : 'forge'}/${full}/unix_args.txt`))
      }
      case 'download.geysermc.org': {
        const [, , , project = '', , , , , , platform] = path.split('/')
        const data = Buffer.from(`${project} für ${platform}`)
        if (platform) return file(data)
        const names = Object.fromEntries(
          ['spigot', 'velocity', 'fabric', 'neoforge'].map((name) => [
            name,
            {
              name: `${project === 'geyser' ? 'Geyser' : 'floodgate'}-${name}.jar`,
              sha256: hash('sha256', Buffer.from(`${project} für ${name}`)),
            },
          ]),
        )
        return json({ project_id: project, version: '2.12.0', build: 1200, downloads: names })
      }
      case 'api.mojang.com': {
        const given = /^\/users\/profiles\/minecraft\/(\w{1,16})$/.exec(path)?.[1]
        const wanted = given?.toLowerCase()
        if (given && everyone && ![...met].some((entry) => entry.toLowerCase() === wanted)) meet(given)
        const name = [...met].find((entry) => entry.toLowerCase() === wanted)
        return name ? json({ id: uuidOf(name), name }) : json({ path, errorMessage: `Couldn't find any profile with name ${wanted}` }, 404)
      }
      case 'api.geysermc.org': {
        const given = /^\/v2\/utils\/uuid\/bedrock_or_java\/(.+)$/.exec(path)?.[1]
        const prefix = url.searchParams.get('prefix')
        if (!given || !prefix || prefix.length > 16) return json({ message: 'you have to provide a prefix' }, 400)
        const gamertag = given.startsWith(prefix) ? given.slice(prefix.length) : null
        if (gamertag === null)
          return new Response(null, { status: 302, headers: { location: `https://api.mojang.com/users/profiles/minecraft/${given}` } })
        if (services.shyGeyser) return json({ message: 'unable to handle request: too much traffic' }, 503)
        const known = GAMERTAGS[gamertag] ?? (everyone && /^[\w ]{1,16}$/.test(gamertag) ? uuidOf(gamertag).slice(0, 12) : null)
        return known ? json({ name: prefix + gamertag, id: `00000000000000000009${known}` }) : new Response(null, { status: 204 })
      }
      case 'sessionserver.mojang.com': {
        const name = [...met].find((entry) => path.endsWith(uuidOf(entry)))
        if (!name) return new Response(null, { status: 204 })
        const textures = Buffer.from(
          JSON.stringify({ textures: { SKIN: { url: `http://textures.minecraft.net/texture/${name}` } } }),
        ).toString('base64')
        return json({ id: uuidOf(name), name, properties: [{ name: 'textures', value: textures }] })
      }
      case 'textures.minecraft.net':
        return file(skinOf(path.split('/').at(-1)!), 'image/png')
      case 'discord.com': {
        if (path.startsWith('/api/v10/')) return discord.rest(method, path.slice('/api/v10/'.length) + url.search, body, headers)
        if (services.slowDiscord > 0) {
          services.slowDiscord--
          return json({ message: 'You are being rate limited.', retry_after: 0.05, global: false }, 429)
        }
        const {
          content,
          embeds = [],
          username = '',
        } = (body ?? {}) as { content?: string; embeds?: { title?: string; description?: string }[]; username?: string }
        const wrong =
          (!content && embeds.length === 0) ||
          (content ?? '').length > 2000 ||
          embeds.length > 10 ||
          /discord|clyde/i.test(username) ||
          embeds.some(({ title = '', description = '' }) => title.length > 256 || description.length > 4096) ||
          embeds.reduce((sum, { title = '', description = '' }) => sum + title.length + description.length, 0) > 6000
        if (wrong) return json({ message: 'Invalid Form Body', code: 50035 }, 400)
        const message = /^\/api\/webhooks\/\d+\/[\w-]+\/messages\/(\d+)$/.exec(path)?.[1]
        if (method === 'PATCH') {
          const known = posts.find(({ id }) => id === message)
          if (!known) return json({ message: 'Unknown Message', code: 10008 }, 404)
          known.body = body!
          return json({ id: known.id })
        }
        if (method !== 'POST' || message) return json({ message: '405: Method Not Allowed', code: 0 }, 405)
        if (url.searchParams.get('wait') === 'true') {
          posts.push({ id: String(1_000_000 + posts.length), body: body! })
          return json({ id: posts.at(-1)!.id })
        }
        received.push({ url: url.href, body: body!, headers: Object.fromEntries(headers) })
        return new Response(null, { status: 204 })
      }
      case 'api.telegram.org': {
        const { chat_id: chat, text = '', parse_mode: mode } = (body ?? {}) as { chat_id?: string; text?: string; parse_mode?: string }
        if (!/^\/bot123456:[\w-]+\/sendMessage$/.test(path)) return json({ ok: false, error_code: 401, description: 'Unauthorized' }, 401)
        const bare = text.replace(/<\/?b>/g, '')
        if (!chat || !text || text.length > 4096 || (mode === 'HTML' && /[<>]/.test(bare)))
          return json({ ok: false, error_code: 400, description: "Bad Request: can't parse entities" }, 400)
        received.push({ url: url.href, body: body!, headers: Object.fromEntries(headers) })
        return json({ ok: true, result: { message_id: 1 } })
      }
      case 'hooks.slack.com': {
        const { text, blocks = [] } = (body ?? {}) as { text?: string; blocks?: { type: string; text: { type: string; text: string } }[] }
        if (!text || blocks.length > 50 || blocks.some((block) => !block.text.text || block.text.text.length > 3000))
          return new Response('invalid_blocks', { status: 400 })
        received.push({ url: url.href, body: body!, headers: Object.fromEntries(headers) })
        return new Response('ok')
      }
      case 'api.mclo.gs': {
        if (path !== '/1/log' || method !== 'POST') return json({ success: false, error: 'Not found' }, 404)
        if (!body?.content) return json({ success: false, error: "Required field 'content' not found." }, 400)
        received.push({ url: url.href, body, headers: Object.fromEntries(headers) })
        return json({
          success: true,
          id: 'aB3xYz9',
          url: 'https://mclo.gs/aB3xYz9',
          raw: 'https://api.mclo.gs/1/raw/aB3xYz9',
          token: 'f'.repeat(64),
        })
      }
      case 'ntfy.sh': {
        const { topic, priority } = (body ?? {}) as { topic?: string; priority?: number }
        if (path !== '/' || !topic || !(Number(priority) >= 1 && Number(priority) <= 5))
          return json({ code: 40009, http: 400, error: 'invalid request: topic invalid' }, 400)
        received.push({ url: url.href, body: body!, headers: Object.fromEntries(headers) })
        return json({ id: 'a', topic, event: 'message' })
      }
      case 'raw.githubusercontent.com':
        if (path === '/misode/mcmeta/summary/versions/data.min.json')
          return json(GAMES.map(([id, type]) => ({ id, name: id, type, stable: type === 'release' })))
        switch (/^\/misode\/mcmeta\/[\w.]+-((?:summary|assets-json)\/.+)$/.exec(path)?.[1]) {
          case 'summary/commands/data.min.json':
            return json(commands)
          case 'summary/registries/data.min.json':
            return json(REGISTRIES)
          case 'summary/item_components/data.min.json':
            return json(TRAITS)
          case 'summary/data/advancement/data.min.json':
            return json(GOALS)
          case 'assets-json/assets/minecraft/lang/de_de.json':
            return json(linesOf(true))
          default:
            return /-assets-json\/assets\/minecraft\/lang\/[a-z]{2}_[a-z]{2}\.json$/.test(path)
              ? json(linesOf(false))
              : new Response('404: Not Found', { status: 404 })
        }
      case 'melder.example.com':
        received.push({ url: url.href, body: body!, headers: Object.fromEntries(headers) })
        return new Response('', { status: 200 })
      default:
        return new Response('', { status: 404 })
    }
  }

  const services: Services = {
    discord,
    calls,
    received,
    posts,
    versions,
    slowDiscord: 0,
    shyGeyser: false,
    minds: createMinds(brain),
    fetch: async (input, init = {}) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.hostname === '127.0.0.1') return realFetch(input, init)
      const method = init.method ?? 'GET'
      if (init.body instanceof Uint8Array)
        return services.post?.(url, Buffer.from(init.body), new Headers(init.headers)) ?? new Response('', { status: 404 })
      const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null
      const headers = new Headers(init.headers)
      if (body && headers.get('content-type') !== 'application/json') return new Response('', { status: 415 })
      calls.push({ method, url: url.href, body })
      return (await services.minds.answer(url, method, body, headers)) ?? answer(url, method, body, headers)
    },
  }
  return services
}

export { NEWEST, uuidOf }
