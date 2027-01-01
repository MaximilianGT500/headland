import { JAVA_VERSIONS } from '../shared/software.ts'
import { m } from '../shared/speech.ts'
import type { Fix, Problem } from '../shared/types.ts'
import { withoutChat } from './ai/veil.ts'
import { javaFor } from './software.ts'

interface Facts {
  code: number | null
  outOfMemory: boolean
  memory: number
  port: number
  java: number
  files: string[]
}

const MOST_LINE = 1500

type Finding = Omit<Problem, 'at' | 'line'>
type Rule = [pattern: RegExp, explain: (match: RegExpExecArray, facts: Facts) => Finding | null]

const gigabytes = (memory: number) => ({ bytes: memory * 1024 * 1024 })
const more = (memory: number): Fix => {
  const next = Math.ceil((memory * 1.5) / 512) * 512
  return { kind: 'memory', memory: next, label: m`Auf ${gigabytes(next)} erhöhen` }
}
const simple = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '')

function fileOf(id: string, files: string[]): string | null {
  const wanted = simple(id)
  if (wanted.length < 3) return null
  const named = files
    .map((file) => ({
      file,
      name: simple(
        file
          .split('/')
          .at(-1)!
          .replace(/\.jar$/i, ''),
      ),
    }))
    .sort((one, other) => one.name.length - other.name.length)
  return (named.find(({ name }) => name.startsWith(wanted)) ?? named.find(({ name }) => name.includes(wanted)))?.file ?? null
}

const disable = (id: string, files: string[]): Fix | null => {
  const path = fileOf(id, files)
  return path ? { kind: 'disable', path, label: m`${path.split('/').at(-1)} abschalten` } : null
}

const RULES: Rule[] = [
  [
    /You need to agree to the EULA/,
    () => ({
      title: m`Die EULA ist nicht bestätigt`,
      text: m`Öffne die Datei eula.txt und setz eula=true, wenn du einverstanden bist.`,
      fix: null,
    }),
  ],
  [
    /class file version (\d+)(?:\.\d+)?\), this version of the Java Runtime only recognizes class file versions up to/,
    (match) => {
      const java = javaFor(Number(match[1]) - 44)
      return {
        title: m`Der Server braucht Java ${java}`,
        text: m`Er oder eine seiner Dateien wurde für eine neuere Java-Version gebaut.`,
        fix: { kind: 'java', java, label: m`Java ${java} nehmen` },
      }
    },
  ],
  [
    /Unsupported Java detected \([\d.]+\)\. Only up to Java (\d+) is supported/,
    (match) => ({
      title: m`Die Java-Version ist zu neu`,
      text: m`Dieser Server läuft höchstens mit Java ${match[1]}.`,
      fix: { kind: 'java', java: JAVA_VERSIONS.findLast((java) => java <= Number(match[1])) ?? 8, label: m`Passende Version nehmen` },
    }),
  ],
  [
    /Unrecognized VM option '?([^'\s]+)|Could not create the Java Virtual Machine/,
    (match) => ({
      title: m`Ein Java-Schalter wird nicht verstanden`,
      text: match[1]
        ? m`Java kennt „${match[1]}“ nicht. Nimm ihn unter Einstellungen heraus.`
        : m`Prüf die eigenen Schalter unter Einstellungen.`,
      fix: null,
    }),
  ],
  [
    /java\.lang\.OutOfMemoryError|There is insufficient memory for the Java Runtime/,
    (_match, { memory }) => ({
      title: m`Der Arbeitsspeicher hat nicht gereicht`,
      text: m`Der Server hatte ${gigabytes(memory)} und wollte mehr.`,
      fix: more(memory),
    }),
  ],
  [
    /FAILED TO BIND TO PORT|Address already in use/,
    () => ({
      title: m`Im Container ist der Port schon belegt`,
      text: m`Vermutlich lauscht ein Plugin oder Mod auf demselben Port wie das Spiel. Gib ihm in seiner Einstellungsdatei einen anderen.`,
      fix: null,
    }),
  ],
  [
    /(?:Attempted to load class|Cannot load class) (net[/.]minecraft[/.]client\S*) .*(?:DEDICATED_SERVER|environment type SERVER)|invalid dist DEDICATED_SERVER/,
    (_match, { files }) => {
      const culprit = files.length === 1 ? files[0]! : null
      return {
        title: m`Ein Mod läuft nur auf dem Client`,
        text: m`Er greift auf Teile des Spiels zu, die ein Server nicht hat. Schalt Mods ab, die unter Mods als „Nur Client“ stehen.`,
        fix: culprit ? { kind: 'disable', path: culprit, label: m`${culprit.split('/').at(-1)} abschalten` } : null,
      }
    },
  ],
  [
    /Mod '([^']+)' \(([^)]+)\) [^ ]+ requires (?:any version|version [^,]+|.*?) of (?:mod )?'?([a-z0-9_-]+)'?(?: \(([^)]+)\))?, which is missing/i,
    (match) => {
      const id = match[4] ?? match[3]!
      return {
        title: m`„${match[1]}“ braucht ${id}`,
        text: m`Diese Abhängigkeit fehlt. Installier sie, oder nimm den Mod heraus.`,
        fix: { kind: 'install', query: id, label: m`${id} suchen` },
      }
    },
  ],
  [
    /Mod ID: '([^']+)', Requested by: '([^']+)', Expected range: '([^']+)', Actual version: '([^']+)'/,
    (match) => ({
      title: m`„${match[2]}“ braucht ${match[1]}`,
      text:
        match[4] === '[MISSING]'
          ? m`Diese Abhängigkeit fehlt. Installier sie, oder nimm den Mod heraus.`
          : m`Installiert ist ${match[4]}, gebraucht wird ${match[3]}.`,
      fix: { kind: 'install', query: match[1]!, label: m`${match[1]} suchen` },
    }),
  ],
  [
    /Unknown\/missing dependency plugins: \[([^\]]+)\]/,
    (match) => {
      const first = match[1]!.split(',')[0]!.trim()
      return {
        title: m`Ein Plugin braucht ${match[1]}`,
        text: m`Ohne diese Abhängigkeit lädt es nicht.`,
        fix: { kind: 'install', query: first, label: m`${first} suchen` },
      }
    },
  ],
  [
    /Found (?:a )?duplicate mods?[^\n]*?([a-z0-9_-]+)?|DuplicateModsFoundException/i,
    () => ({
      title: m`Ein Mod liegt doppelt im Ordner`,
      text: m`Unter Mods stehen die Doppelten ganz oben. Lösch die ältere Datei.`,
      fix: null,
    }),
  ],
  [
    /Mixin apply (?:for mod (\S+) )?failed (\S+?)\.mixins?\.json|Mixin config (\S+?)\.mixins?\.json .*could not be/,
    (match, { files }) => {
      const id = (match[1] ?? match[2] ?? match[3] ?? '').split('/').at(-1)!
      return {
        title: m`Der Mod „${id}“ passt nicht zu dieser Version`,
        text: m`Er konnte sich nicht ins Spiel einklinken. Aktualisier ihn, oder schalt ihn ab.`,
        fix: disable(id, files),
      }
    },
  ],
  [
    /A single server tick took ([\d.]+) seconds/,
    (match) => ({
      title: m`Der Server hing fest`,
      text: m`Ein einzelner Tick hat ${Math.round(Number(match[1]))} Sekunden gedauert, danach hat Minecraft sich selbst beendet.`,
      fix: null,
    }),
  ],
  [
    /No space left on device/,
    () => ({ title: m`Der Speicherplatz ist voll`, text: m`Mach Platz, zum Beispiel mit alten Backups, und starte dann neu.`, fix: null }),
  ],
  [
    /This world was saved with a newer version|Attempting to load .*newer version|DowngradeException|Server attempted to load chunk saved with newer version/,
    () => ({
      title: m`Die Welt stammt aus einer neueren Version`,
      text: m`Minecraft kann Welten nicht zurückstufen. Nimm die neuere Version, oder stell ein älteres Backup wieder her.`,
      fix: null,
    }),
  ],
  [
    /session\.lock: already locked|Failed to lock|already locked \(possibly by other Minecraft instance/,
    () => ({
      title: m`Die Welt ist noch geöffnet`,
      text: m`Ein anderer Prozess benutzt sie. Wart einen Moment und starte dann neu.`,
      fix: null,
    }),
  ],
  [
    /Failed to (?:read|load) (?:level\.dat|world data)|Exception reading .*level\.dat/,
    () => ({
      title: m`Die Welt ist beschädigt`,
      text: m`Die Datei level.dat lässt sich nicht lesen. Stell das letzte Backup wieder her.`,
      fix: null,
    }),
  ],
  [
    /Unable to access jarfile (\S+)|Could not find or load main class/,
    () => ({
      title: m`Die Serverdatei fehlt`,
      text: m`Richte den Server unter Einstellungen neu ein. Welten und Einstellungen bleiben dabei erhalten.`,
      fix: null,
    }),
  ],
]

export const ENDED = m`Der Server hat sich unerwartet beendet`

export function diagnose(printed: string[], facts: Facts): Problem {
  const at = Date.now()
  const lines = withoutChat(printed.map((line) => line.slice(0, MOST_LINE))).filter((line) => !line.includes(' issued server command: '))
  for (const [pattern, explain] of RULES)
    for (const line of lines) {
      const match = pattern.exec(line)
      const finding = match && explain(match, facts)
      if (finding) return { ...finding, line: line.slice(0, 400), at }
    }
  if (facts.outOfMemory || facts.code === 137)
    return {
      title: facts.outOfMemory ? m`Der Container brauchte zu viel Arbeitsspeicher` : m`Der Server wurde von außen beendet`,
      text: facts.outOfMemory
        ? m`Docker hat ihn bei ${gigabytes(facts.memory)} gestoppt.`
        : m`Meist räumt das Betriebssystem so auf, wenn dem Rechner der Arbeitsspeicher ausgeht.`,
      line: null,
      fix: facts.outOfMemory ? more(facts.memory) : null,
      at,
    }
  const last = lines.findLast((line) => /exception|error/i.test(line)) ?? null
  return {
    title: ENDED,
    text: facts.code === null ? m`Der Container ist verschwunden.` : m`Er endete mit Code ${facts.code}. Mehr steht in der Konsole.`,
    line: last?.slice(0, 400) ?? null,
    fix: null,
    at,
  }
}
