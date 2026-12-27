import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createConsole, readLine, readRoll, readSignal } from '../server/console.ts'
import { diagnose } from '../server/diagnose.ts'
import { createSpeech } from '../shared/speech.ts'
import type { Problem } from '../shared/types.ts'
import { readLog } from '../web/src/lib/ansi.ts'
import { complete } from '../web/src/lib/complete.ts'
import { motdLines } from '../web/src/lib/motd.ts'

const nobody = () => false
const VANILLA = '[12:00:01] [Server thread/INFO]: '
const HEADS = {
  Vanilla: VANILLA,
  Paper: '[12:00:01 INFO]: ',
  Fabric: '[12:00:01] [Server thread/INFO] (Minecraft) ',
  NeoForge: '[25Dec2026 12:00:01.123] [Server thread/INFO] [net.minecraft.server.MinecraftServer/]: ',
}

for (const [name, head] of Object.entries(HEADS))
  test(`${name}: Start, Beitritt, Chat und Abschied werden erkannt`, () => {
    assert.deepEqual(readSignal(`${head}Done (3.141s)! For help, type "help"`, nobody), { kind: 'ready' })
    assert.deepEqual(readSignal(`${head}Emi joined the game`, nobody), { kind: 'join', player: 'Emi' })
    assert.deepEqual(readSignal(`${head}<Mia> Hallo zusammen`, nobody), { kind: 'chat', player: 'Mia', text: 'Hallo zusammen' })
    assert.deepEqual(readSignal(`${head}Lea left the game`, nobody), { kind: 'leave', player: 'Lea' })
  })

test('ab 26.3 steht „System chat:“ davor, auch gefärbt wie bei Paper', () => {
  for (const head of Object.values(HEADS)) {
    assert.deepEqual(readSignal(`${head}System chat: Emi joined the game`, nobody), { kind: 'join', player: 'Emi' })
    assert.deepEqual(readSignal(`${head}System chat: \u001b[38;2;255;255;85mEmi left the game\u001b[0m`, nobody), {
      kind: 'leave',
      player: 'Emi',
    })
    assert.equal(readLine(`${head}System chat: Saved the game`).text, 'Saved the game')
  }
  const death = readSignal(`${VANILLA}System chat: Mia fell from a high place`, (name) => name === 'Mia')
  assert.deepEqual(death, { kind: 'death', player: 'Mia', text: 'fell from a high place' })
  const line = readLog({ seq: 1, text: '[12:00:01 INFO]: System chat: \u001b[93mEmi joined the game\u001b[0m' })
  assert.deepEqual([line.plain, line.spans.map(({ text }) => text)], ['Emi joined the game', ['Emi joined the game']])
  assert.equal(readLine(`${VANILLA}<Mia> System chat: Emi joined the game`).text, '<Mia> System chat: Emi joined the game')
})

test('Anmeldung und Verbindungsende zählen auch ohne die Meldungen im Chat', () => {
  const paper = '[12:00:01 INFO]: '
  assert.deepEqual(readSignal(`${paper}Emi[/203.0.113.7:51234] logged in with entity id 5 at ([minecraft:overworld]0, 64, 0)`, nobody), {
    kind: 'login',
    player: 'Emi',
    ip: '203.0.113.7',
  })
  assert.deepEqual(readSignal(`${paper}Emi[IP hidden] logged in with entity id 5 at (0, 64, 0)`, nobody), {
    kind: 'login',
    player: 'Emi',
    ip: null,
  })
  assert.deepEqual(readSignal(`${paper}Emi lost connection: Disconnected`, nobody), { kind: 'leave', player: 'Emi' })
  assert.equal(readSignal(`${paper}Emi (c0ffee00-0000-4000-8000-000000000001) lost connection: Disconnected`, nobody), null)
})

test('Velocity meldet Start, Beitritt und Abschied auf seine Art', () => {
  const head = '[12:00:01 INFO]: '
  assert.deepEqual(readSignal(`${head}Done (1.2s)!`, nobody), { kind: 'ready' })
  assert.deepEqual(readSignal(`${head}[connected player] Emi (/203.0.113.7:51234) has connected`, nobody), {
    kind: 'login',
    player: 'Emi',
    ip: '203.0.113.7',
  })
  assert.deepEqual(readSignal(`${head}[connected player] Mia (<ip address withheld>) has connected`, nobody), {
    kind: 'login',
    player: 'Mia',
    ip: null,
  })
  for (const end of ['has disconnected', 'has disconnected: Timed out'])
    assert.deepEqual(readSignal(`${head}[connected player] Emi (/203.0.113.7:51234) ${end}`, nobody), { kind: 'leave', player: 'Emi' })
  assert.equal(readSignal(`${head}[server connection] Emi -> survival has connected`, nobody), null)
})

test('die Liste der Spieler zählt nur, wenn sie vollständig zu lesen ist', () => {
  const [emi, mia] = ['c0ffee00-0000-4000-8000-000000000001', 'c0ffee00-0000-4000-8000-000000000002']
  assert.deepEqual(
    [...readRoll(`There are 2 of a max of 20 players online: Emi (${emi}), .Mia (${mia})`)!],
    [
      ['Emi', emi],
      ['.Mia', mia],
    ],
  )
  assert.equal(readRoll('There are 0 of a max of 20 players online: ')!.size, 0)
  assert.equal(readRoll(`There are 2 of a max of 20 players online: Emi (${emi}), Ein Name mit Leerzeichen`), null)
  assert.equal(readRoll('Unknown or incomplete command. See below for error'), null)
})

test('der Fortschritt von Chunky wird gelesen und flutet die Konsole nicht', () => {
  const lines: string[] = []
  const quiet: string[] = []
  const feed = createConsole(
    ({ text }) => lines.push(text),
    (text) => quiet.push(text),
  )
  const progress =
    '[12:00:01 INFO]: [Chunky] Task running for minecraft:overworld. Processed: 1234 chunks (12.34%), ETA: 1:02:03, Rate: 98.7 cps, Current: 4, -9'
  feed.feed(Buffer.from(`${progress}\n[12:00:01 INFO]: <Mia> [Chunky] Task running for alle\n`))
  assert.deepEqual([lines.length, quiet], [1, [progress]])
  assert.deepEqual(readSignal(progress, nobody), {
    kind: 'generating',
    world: 'minecraft:overworld',
    chunks: 1234,
    share: 0.1234,
    left: 3723,
    rate: 98.7,
  })
})

test('die IP-Adresse kommt mit IPv4 und IPv6 an', () => {
  assert.deepEqual(readSignal(`${VANILLA}Emi[/203.0.113.7:51234] logged in with entity id 5 at (0, 64, 0)`, nobody), {
    kind: 'login',
    player: 'Emi',
    ip: '203.0.113.7',
  })
  assert.deepEqual(readSignal(`${VANILLA}Emi[/[2001:db8:0:0:0:0:0:1]:51234] logged in with entity id 5 at (0, 64, 0)`, nobody), {
    kind: 'login',
    player: 'Emi',
    ip: '2001:db8:0:0:0:0:0:1',
  })
})

test('ein Tod zählt nur bei Spielern, die online sind', () => {
  const line = `${VANILLA}Mia was blown up by Creeper`
  assert.equal(readSignal(line, nobody), null)
  assert.deepEqual(
    readSignal(line, (name) => name === 'Mia'),
    { kind: 'death', player: 'Mia', text: 'was blown up by Creeper' },
  )
})

test('niemand täuscht im Chat einen Beitritt vor', () => {
  assert.deepEqual(readSignal(`${VANILLA}<Mia> Emi joined the game`, nobody), { kind: 'chat', player: 'Mia', text: 'Emi joined the game' })
  assert.equal(readSignal('Emi joined the game', nobody), null)
})

test('Fehler und Warnungen behalten ihr Gewicht', () => {
  assert.equal(readLine('[12:00:01] [Server thread/WARN]: Achtung').weight, 'warn')
  assert.equal(readLine('[12:00:01 ERROR]: Kaputt').weight, 'error')
  assert.equal(readLog({ seq: 1, text: '\tat net.minecraft.Main.run(Main.java:1)' }).weight, 'error')
})

test('halbe Zeilen und Umlaute über zwei Pakete kommen ganz an', () => {
  const lines: string[] = []
  const feed = createConsole(({ text }) => lines.push(text))
  const bytes = Buffer.from('Die Tür ist auf\nund zu\n')
  feed.feed(bytes.subarray(0, 6))
  feed.feed(bytes.subarray(6))
  assert.deepEqual(lines, ['Die Tür ist auf', 'und zu'])
})

test('eine Rückfrage bleibt in der Konsole unsichtbar', async () => {
  const lines: string[] = []
  const feed = createConsole(({ text }) => lines.push(text))
  const answer = feed.ask(/^There are \d+/, /^There are \d+/, 500)
  feed.feed(Buffer.from(`${VANILLA}There are 0 of a max of 20 players online:\n${VANILLA}Weiter\n`))
  assert.deepEqual(await answer, ['There are 0 of a max of 20 players online:'])
  assert.deepEqual(lines, [`${VANILLA}Weiter`])
})

const { say: german } = createSpeech('de')
const fixOf = ({ fix }: Problem) => fix && { ...fix, label: german(fix.label) }
const facts = { code: 1, outOfMemory: false, memory: 3072, port: 25565, java: 21, files: ['mods/himmel-1.2.jar'] }

test('zu wenig Speicher führt zu einem Vorschlag', () => {
  const found = diagnose(['java.lang.OutOfMemoryError: Java heap space'], facts)
  assert.equal(found.title, 'Der Arbeitsspeicher hat nicht gereicht')
  assert.equal(german(found.text), 'Der Server hatte 3\u00a0GB und wollte mehr.')
  assert.deepEqual(fixOf(found), { kind: 'memory', memory: 4608, label: 'Auf 4,5\u00a0GB erhöhen' })
})

test('eine zu alte Java-Version wird beim Namen genannt', () => {
  const found = diagnose(
    [
      'java.lang.UnsupportedClassVersionError: net/minecraft/Main has been compiled by a more recent version of the Java Runtime (class file version 69.0), this version of the Java Runtime only recognizes class file versions up to 65.0',
    ],
    facts,
  )
  assert.deepEqual(fixOf(found), { kind: 'java', java: 25, label: 'Java 25 nehmen' })
})

test('eine fehlende Abhängigkeit lässt sich gleich suchen', () => {
  const found = diagnose(["\t - Mod 'Mühlen' (muehlen) 1.3.0 requires any version of zahnrad_api, which is missing!"], facts)
  assert.deepEqual(fixOf(found), { kind: 'install', query: 'zahnrad_api', label: 'zahnrad_api suchen' })
})

test('Tab ergänzt Befehle, Spieler und Wahrheitswerte', () => {
  const tree = {
    n: {
      give: { n: { targets: { a: 'player' as const, n: {} } } },
      gamerule: { n: { pvp: { n: { value: { a: 'bool' as const } } } } },
      gamemode: {},
    },
  }
  assert.deepEqual(complete(tree, 'ga', []).options, ['gamerule', 'gamemode'])
  assert.deepEqual(complete(tree, 'give E', ['Emi', 'Mia']).options, ['Emi'])
  assert.deepEqual(complete(tree, 'gamerule pvp ', []).options, ['true', 'false'])
})

test('Farben in der Serverliste gelten bis zum nächsten Zeichen', () => {
  const [first, second] = motdLines('§6§lSurvival §rmit Freunden\nZweite §aZeile\nDritte')
  assert.deepEqual(
    first!.map(({ text, color, bold }) => [text, color, bold]),
    [
      ['Survival ', '6', true],
      ['mit Freunden', '7', false],
    ],
  )
  assert.deepEqual(
    second!.map(({ text, color }) => [text, color]),
    [
      ['Zweite ', '7'],
      ['Zeile', 'a'],
    ],
  )
})
