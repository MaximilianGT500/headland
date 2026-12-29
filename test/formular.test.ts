import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { type FieldValue, type Form, keyOf, readForm, writeField } from '../shared/forms/index.ts'
import { zipOf } from '../server/demo/services.ts'
import { belongs } from '../server/tuning.ts'
import type { ConfigFile, FileContent } from '../shared/types.ts'
import { openBench, type Bench } from './werkzeug.ts'

const YAML = `# Einstellungen von Wegpunkte

# Wie weit man sehen kann.
# Range: 1 ~ 64
distance: 12 # in Blöcken
enabled: yes
name: Mias Hafen
greeting: '&aHallo, it''s me'
quoted: "Zeile \\"eins\\""
wrapped: Dieser Text ist so lang, dass ihn das Plugin beim Speichern
  in die nächste Zeile umgebrochen hat
empty:
# Wer was darf
groups:
  # Values: guest, friend, owner
  standard: guest
  members:
  - Emi
  - 'Lea'
  # Mia kam später dazu
  - Mia
  colors: [red, "dark blue", '#fff']
  deep:
    ratio: 0.5
rules:
  - block: stone
    allow: true
motd: |
  Zeile eins
  Zeile zwei
last: ON
`
const TOML = `# Beispiel für eine Datei von NeoForge
[general]
	#Wie viele Kisten jemand haben darf.
	#Default: 9
	#Range: 0 ~ 54
	slots = 27
	#Allowed Values: EASY, NORMAL, HARD
	mode = "NORMAL"
	#Range: > 0
	speed = 1.5
	blocked = ["minecraft:tnt", "minecraft:lava_bucket"]
	names = [
		"Emi",
		"Lea",
	]
	path = 'C:\\Welten'

	[general.client]
	on = false
	since = 2026-12-29

[[ports]]
	port = 1
`
const JSON5 = [
  '{',
  '  // Zeigt die Namen über den Köpfen',
  '  "names": true,',
  '  /* Farbe der Schrift',
  '     Default: "white" */',
  '  "color": "red",',
  '  "size": 1.0, /*in Punkten*/',
  `  inner: { list: ["a", "b"], 'empty': [], other: [{ x: 1 }] },`,
  '}',
  '',
].join('\n')
const HOCON = `# Darf die Karte Dateien von Mojang laden?
accept-download: false
data = "bluemap"
web {
  # Default is 8100
  port: 8100
  root = bluemap/web
  tags = [ eins, zwei ]
  secret = \${GEHEIM}
}
`
const PROPERTIES = `#Simple Voice Chat server config
#Tue Dec 29 13:00:00 CET 2026

# Der Port, auf dem der Sprachchat läuft
# Range: -1 ~ 65535
port=24454
max_voice_distance=48.0
enable_groups=true
bind_address=
greeting=Gr\\u00fc\\u00dfe \\: Emi
`
const FORGE = `# Configuration file

general {
    # Tiere greifen nachts an [default: true]
    B:angryAnimals=true

    # Wie viele es höchstens sind [range: 1 ~ 64, default: 16]
    I:"max count"=16
    D:factor=1.5
    S:mode=NEAR

    S:blocked <
        minecraft:stone
        minecraft:dirt
     >

    inner {
        S:none <
         >
    }
}
`
const FILES: Record<string, string> = {
  'config.yml': YAML,
  'mod-common.toml': TOML,
  'mod.json5': JSON5,
  'core.conf': HOCON,
  'voicechat.properties': PROPERTIES,
  'alt.cfg': FORGE,
}

const valuesOf = (form: Form | null) => Object.fromEntries(form!.fields.map(({ path, value }) => [path.join('.'), value]))
const at = (name: string, text: string, path: string) => readForm(name, text)!.fields.findIndex((field) => field.path.join('.') === path)
const change = (name: string, path: string, value: FieldValue, text = FILES[name]!) => writeField(name, text, at(name, text, path), value)
const lineOf = (text: string | null, part: string) => text!.split('\n').find((line) => line.includes(part))

test('YAML wird gelesen, wie es die Plugins lesen', () => {
  const form = readForm('config.yml', YAML)!
  assert.deepEqual(valuesOf(form), {
    distance: '12',
    enabled: true,
    name: 'Mias Hafen',
    greeting: "&aHallo, it's me",
    quoted: 'Zeile "eins"',
    wrapped: 'Dieser Text ist so lang, dass ihn das Plugin beim Speichern in die nächste Zeile umgebrochen hat',
    empty: '',
    'groups.standard': 'guest',
    'groups.members': ['Emi', 'Lea', 'Mia'],
    'groups.colors': ['red', 'dark blue', '#fff'],
    'groups.deep.ratio': '0.5',
    last: true,
  })
  assert.deepEqual(form.closed, [['rules'], ['motd']])
  const [distance] = form.fields
  assert.deepEqual(
    [distance!.kind, distance!.min, distance!.max, distance!.whole, distance!.note],
    ['number', 1, 64, true, 'Wie weit man sehen kann.\nin Blöcken'],
  )
  assert.deepEqual(form.fields[7]!.options, ['guest', 'friend', 'owner'])
  assert.equal(form.notes.get('groups'), 'Wer was darf')
})

test('beim Ändern bleibt alles andere in der Datei, wie es war', () => {
  assert.equal(change('config.yml', 'distance', '20'), YAML.replace('distance: 12 #', 'distance: 20 #'))
  assert.equal(change('config.yml', 'enabled', false), YAML.replace('enabled: yes', 'enabled: no'))
  assert.equal(change('config.yml', 'last', false), YAML.replace('last: ON', 'last: OFF'))
  assert.equal(lineOf(change('config.yml', 'name', 'ja: nein'), 'name:'), "name: 'ja: nein'")
  assert.equal(lineOf(change('config.yml', 'empty', 'voll'), 'empty:'), 'empty: voll')
  assert.equal(change('config.yml', 'groups.members', ['Emi', 'Lea', 'Mia', 'Emily']), YAML.replace('  - Mia\n', '  - Mia\n  - Emily\n'))
  assert.match(change('config.yml', 'groups.members', [])!, /members: \[\]\n {2}colors/)
  assert.equal(lineOf(change('config.yml', 'groups.colors', ['red', 'a, b']), 'colors'), "  colors: [red, 'a, b']")
  assert.equal(change('mod-common.toml', 'general.speed', '2'), TOML.replace('speed = 1.5', 'speed = 2.0'))
  assert.equal(change('mod-common.toml', 'general.names', ['Emi', 'Mia', 'Lea']), TOML.replace('\t\t"Lea",', '\t\t"Mia",\n\t\t"Lea",'))
  assert.equal(change('mod-common.toml', 'general.path', "it's"), TOML.replace("'C:\\Welten'", '"it\'s"'))
  assert.equal(change('mod.json5', 'size', '2'), JSON5.replace('1.0', '2.0'))
  assert.equal(change('mod.json5', 'inner.list', ['a', 'c', 'b']), JSON5.replace('["a", "b"]', '["a", "c", "b"]'))
  assert.equal(change('mod.json5', 'inner.empty', ['x']), JSON5.replace("'empty': []", '\'empty\': ["x"]'))
  assert.equal(change('core.conf', 'web.root', 'karten/web'), HOCON.replace('bluemap/web', 'karten/web'))
  assert.equal(change('core.conf', 'web.root', 'a, b'), HOCON.replace('bluemap/web', '"a, b"'))
  assert.equal(
    change('voicechat.properties', 'greeting', 'Grüße aus Łódź'),
    PROPERTIES.replace(/greeting=.*/, 'greeting=Grüße aus \\u0141\\u00f3d\\u017a'.replace('\\u00f3', 'ó')),
  )
  assert.equal(change('alt.cfg', 'general.max count', '32'), FORGE.replace('"max count"=16', '"max count"=32'))
  assert.equal(
    change('alt.cfg', 'general.blocked', ['minecraft:stone', 'minecraft:sand', 'minecraft:dirt']),
    FORGE.replace('minecraft:stone\n', 'minecraft:stone\n        minecraft:sand\n'),
  )
})

test('die anderen Formate bringen Werte, Grenzen und Erklärungen mit', () => {
  const toml = readForm('mod-common.toml', TOML)!
  assert.deepEqual(valuesOf(toml), {
    'general.slots': '27',
    'general.mode': 'NORMAL',
    'general.speed': '1.5',
    'general.blocked': ['minecraft:tnt', 'minecraft:lava_bucket'],
    'general.names': ['Emi', 'Lea'],
    'general.path': 'C:\\Welten',
    'general.client.on': false,
  })
  const [slots, mode, speed] = toml.fields
  assert.deepEqual([slots!.min, slots!.max, slots!.standard, slots!.note], [0, 54, '9', 'Wie viele Kisten jemand haben darf.'])
  assert.deepEqual([mode!.options, speed!.min, speed!.max, speed!.whole], [['EASY', 'NORMAL', 'HARD'], 0, null, false])
  assert.deepEqual(toml.closed, [['general', 'client', 'since'], ['ports']])

  const json = readForm('mod.json5', JSON5)!
  assert.deepEqual(valuesOf(json), { names: true, color: 'red', size: '1.0', 'inner.list': ['a', 'b'], 'inner.empty': [] })
  assert.deepEqual(
    json.fields.map(({ note }) => note),
    ['Zeigt die Namen über den Köpfen', 'Farbe der Schrift', 'in Punkten', '', ''],
  )
  assert.deepEqual([json.fields[1]!.standard, json.closed], ['white', [['inner', 'other']]])

  const hocon = readForm('core.conf', HOCON)!
  assert.deepEqual(valuesOf(hocon), {
    'accept-download': false,
    data: 'bluemap',
    'web.port': '8100',
    'web.root': 'bluemap/web',
    'web.tags': ['eins', 'zwei'],
  })
  assert.deepEqual([hocon.fields[0]!.note, hocon.closed], ['Darf die Karte Dateien von Mojang laden?', [['web', 'secret']]])

  const properties = readForm('voicechat.properties', PROPERTIES)!
  assert.deepEqual(valuesOf(properties), {
    port: '24454',
    max_voice_distance: '48.0',
    enable_groups: true,
    bind_address: '',
    greeting: 'Grüße : Emi',
  })
  assert.deepEqual([properties.fields[0]!.note, properties.fields[0]!.max], ['Der Port, auf dem der Sprachchat läuft', 65_535])

  const forge = readForm('alt.cfg', FORGE)!
  assert.deepEqual(valuesOf(forge), {
    'general.angryAnimals': true,
    'general.max count': '16',
    'general.factor': '1.5',
    'general.mode': 'NEAR',
    'general.blocked': ['minecraft:stone', 'minecraft:dirt'],
    'general.inner.none': [],
  })
  const [angry, most] = forge.fields
  assert.deepEqual([angry!.note, angry!.standard, most!.min, most!.max, most!.standard], ['Tiere greifen nachts an', 'true', 1, 64, '16'])
})

const ODD = [
  ...[
    '',
    ' vorn',
    'hinten ',
    "it's",
    'sagt "ja"',
    'a: b',
    'x:',
    'mit # Raute',
    '#',
    '&cRot',
    '*',
    '!ja',
    '%name%',
    '@alle',
    '`',
    '|',
    '>',
    '- x',
    '-',
    '?',
    ',',
  ],
  ...[
    '[x]',
    '{y}',
    'a, b',
    '12:30',
    '5',
    '-1',
    '0x1F',
    '1e5',
    '.5',
    '1_000',
    'true',
    'No',
    'null',
    '~',
    '2026-12-29',
    '<<',
    '=',
    'C:\\Ordner\\neu',
    '\\n',
    '\\',
    "''",
  ],
  ...[
    'ä ö ü ß €',
    '日本',
    '😀',
    'https://example.com/a?b=c#d',
    '//nichts',
    '/* nichts',
    '${x}',
    '$x',
    'Tab\there',
    'zwei\nZeilen',
    '\u2028',
    '§a§lfett',
  ],
]
test('auch schwierige Texte kommen genau so wieder heraus', () => {
  for (const [name, text] of Object.entries(FILES))
    for (const eol of ['\n', '\r\n']) {
      const source = text.replaceAll('\n', eol)
      const form = readForm(name, source)!
      assert.deepEqual(valuesOf(form), valuesOf(readForm(name, text)), name)
      for (const [index, field] of form.fields.entries()) {
        const tries: FieldValue[] =
          field.kind === 'switch'
            ? [!field.value]
            : field.kind === 'number'
              ? ['0', '64']
              : field.kind === 'text'
                ? ODD.filter((odd) => name !== 'alt.cfg' || !/\n|\u2028/.test(odd))
                : name === 'alt.cfg'
                  ? [[], ['a'], [...(field.value as string[]), 'mod:block']]
                  : [[], ['a', ...ODD.slice(3)], [...ODD.slice(3).toReversed(), 'z']]
        for (const value of tries) {
          const next = writeField(name, source, index, value)
          assert.ok(next !== null, `${name} ${keyOf(field.path)} ${JSON.stringify(value)}`)
          const written = readForm(name, next, form)!.fields[index]!
          if (field.kind === 'number') assert.equal(Number(written.value), Number(value))
          else assert.deepEqual(written.value, value, `${name} ${keyOf(field.path)}`)
          assert.equal(next.slice(0, field.from), source.slice(0, field.from))
          assert.ok(next.endsWith(source.slice(field.to)))
          if (eol === '\r\n') assert.ok(!/[^\r]\n/.test(next), `${name} ${keyOf(field.path)} ${JSON.stringify(value)}`)
        }
      }
    }
})

test('was Headland nicht sicher versteht, bleibt Text', () => {
  for (const [name, text] of [
    ['kaputt.yml', 'a: 1\n b: 2\n   c'],
    ['tab.yml', 'a:\n\tb: 1\n'],
    ['liste.yml', '- a\n- b\n'],
    ['zitat.yml', 'a: "offen\nb: 1\n'],
    ['kaputt.toml', 'a = \nb = 1\n'],
    ['kaputt.json', '{"a": 1,, "b" 2}'],
    ['liste.json', '[1, 2]'],
    ['offen.json', '{"a": 1'],
    ['offen.conf', 'a { b = 1'],
    ['quake.cfg', 'set name "Emi"\n'],
    ['leer.yml', '# nur ein Kommentar\n'],
    ['bild.png', 'a: 1'],
  ])
    assert.equal(readForm(name!, text!), null, name)
})

test('Dateien gehören zu dem Plugin oder Mod, dessen Namen sie tragen', () => {
  for (const [entry, name] of [
    ['create-common.toml', 'create'],
    ['Mekanism', 'mekanism'],
    ['sodium-options.json', 'sodium'],
    ['lithium.properties', 'lithium'],
    ['simple-voice-chat', 'simple_voice_chat'],
    ['WorldGuard', 'WorldGuard'],
  ])
    assert.ok(belongs(entry!, [name!]), entry)
  for (const [entry, name] of [
    ['createaddition-common.toml', 'create'],
    ['jei', 'jeiintegration'],
    ['WorldEdit', 'WorldGuard'],
  ])
    assert.ok(!belongs(entry!, [name!]), entry)
})

let bench: Bench
before(async () => {
  bench = await openBench()
})
after(() => bench.close())
const put = async (folder: string, path: string, data: string | Buffer) => {
  await mkdir(dirname(join(folder, path)), { recursive: true })
  await writeFile(join(folder, path), data)
}

test('Headland findet die Einstellungen zu einer Datei und ändert sie über das Formular', async () => {
  const paper = await bench.make({ name: 'Survival' })
  const folder = bench.folderOf(paper)
  await put(
    folder,
    'plugins/wege.jar',
    await zipOf([{ name: 'plugin.yml', from: Buffer.from('name: Wegpunkte\nversion: 1.0\nmain: x.Y\n') }]),
  )
  await put(folder, 'plugins/Wegpunkte/config.yml', YAML)
  await put(folder, 'plugins/Wegpunkte/lang/de.yml', 'a: b\n')
  await put(folder, 'plugins/Wegpunkte/wege.db', 'x')
  await put(folder, 'plugins/Anderes/config.yml', 'a: b\n')
  const found = await bench.emi.get<ConfigFile[]>(`servers/${paper}/content/configs?path=plugins/wege.jar`)
  assert.deepEqual(
    found.map(({ path }) => path),
    ['plugins/Wegpunkte/config.yml', 'plugins/Wegpunkte/lang/de.yml'],
  )
  const area = `servers/${paper}/files/text`
  const file = await bench.emi.get<FileContent>(`${area}?path=${found[0]!.path}`)
  const text = change('config.yml', 'groups.standard', 'friend', file.text)
  await bench.emi.call('PUT', area, { path: file.path, text, changedAt: file.changedAt })
  assert.equal(await readFile(join(folder, found[0]!.path), 'utf8'), YAML.replace('standard: guest', 'standard: friend'))
  await assert.rejects(bench.emi.get(`servers/${paper}/content/configs?path=plugins/gibtsnicht.jar`), /gibt es nicht mehr/)

  const fabric = await bench.make({ name: 'Mods', software: 'fabric' })
  const other = bench.folderOf(fabric)
  await put(
    other,
    'mods/reise.jar',
    await zipOf([{ name: 'fabric.mod.json', from: Buffer.from('{"schemaVersion":1,"id":"reise","version":"1"}') }]),
  )
  await put(other, 'config/reise.json5', JSON5)
  await put(other, 'config/reise/extra.toml', TOML)
  await put(other, 'config/reisebuero.toml', TOML)
  await put(other, 'world/serverconfig/reise-server.toml', TOML)
  const mods = await bench.emi.get<ConfigFile[]>(`servers/${fabric}/content/configs?path=mods/reise.jar`)
  assert.deepEqual(mods.map(({ path }) => path).sort(), [
    'config/reise.json5',
    'config/reise/extra.toml',
    'world/serverconfig/reise-server.toml',
  ])
})
