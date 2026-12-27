import { AREAS as AREA_INFO, RIGHTS as RIGHT_INFO } from '@shared/rights.ts'
import { PROFILE_INFO, SOFTWARE_INFO, type JvmProfile } from '@shared/software.ts'
import type { Text } from '@shared/speech.ts'
import {
  BACKUP_REASON,
  type BrakeArea,
  EVENT_TITLE,
  type Level,
  LEVELS,
  NOTIFY_EVENT,
  SERVER_STATE,
  type ServerState,
  SIDE_TITLE,
  STEP_TITLE,
  TASK_EVENT,
  type TaskEvent,
} from '@shared/types.ts'
import { say, t } from './i18n.ts'

const each = <Key extends string, From, To>(map: Record<Key, From>, change: (entry: From) => To) =>
  Object.fromEntries(Object.entries<From>(map).map(([key, entry]) => [key, change(entry)])) as Record<Key, To>
const words = <Key extends string>(map: Record<Key, Text>) => each(map, say)
const optionsOf = <Key extends string>(map: Record<Key, string>) =>
  Object.entries<string>(map).map(([value, label]) => ({ value: value as Key, label }))

export const EVENT = words(EVENT_TITLE)
export const NOTICE = words(NOTIFY_EVENT)
export const REASON = words(BACKUP_REASON)
export const SIDE = words(SIDE_TITLE)
export const SOFTWARE_NAME = each(SOFTWARE_INFO, ({ title }) => say(title))
export const STEP = words(STEP_TITLE)
export const STATE = each(SERVER_STATE, ({ title, tone }) => ({ title: say(title), tone }))
export const LEVEL = each(LEVELS, ({ title, hint }) => ({ title: say(title), hint: say(hint) }))
export const AREA = each(AREA_INFO, ({ title, hint }) => ({ title: say(title), hint: say(hint) }))
export const RIGHT = each(RIGHT_INFO, ({ title, hint }) => ({ title: say(title), hint: say(hint) }))
export const PROFILE = each(PROFILE_INFO, ({ title, hint }) => ({ title: say(title), hint: say(hint) }))
export const HAPPENING = each(TASK_EVENT, ({ title, minutes }) => ({ title: say(title), minutes: minutes !== null }))

export const EVENTS = optionsOf(EVENT)
export const NOTICES = optionsOf(NOTICE)
export const STEPS = optionsOf(STEP)
export const STAGES = (Object.keys(LEVEL) as Level[]).map((value) => ({ value, label: LEVEL[value].title, hint: LEVEL[value].hint }))
export const PROFILES = optionsOf(each(PROFILE, ({ title }) => title))
export const HAPPENINGS = (Object.keys(HAPPENING) as TaskEvent[]).map((value) => ({ value, label: HAPPENING[value].title }))
export const sayState = (state: ServerState) => STATE[state].title

export const BRAKE: Record<BrakeArea, { title: string; hint: string }> = {
  entities: { title: t`Kreaturen und Gegenstände`, hint: t`Weniger Tiere auf engem Raum und eine kleinere Simulationsweite helfen.` },
  blocks: { title: t`Trichter, Öfen und andere Blöcke`, hint: t`Lange Reihen von Trichtern sind oft der Grund.` },
  redstone: { title: t`Redstone und fließendes Wasser`, hint: t`Oft ist es eine Schaltung, die nie stillsteht.` },
  spawn: { title: t`Neue Kreaturen`, hint: t`Der Server sucht ständig Plätze für neue Tiere und Monster.` },
  growth: { title: t`Wachstum und Wetter`, hint: t`Hängt an der Simulationsweite und der Regel für zufällige Ticks.` },
  chunks: { title: t`Chunks laden und erzeugen`, hint: t`Erzeug die Welt vorab, dann entfällt das meiste davon.` },
  save: { title: t`Welt speichern`, hint: t`Eine schnellere Platte hilft hier am meisten.` },
  players: { title: t`Spieler und Netzwerk`, hint: t`Wächst mit der Zahl der Spieler und der Sichtweite.` },
  functions: { title: t`Datenpakete`, hint: t`Funktionen, die ein Datenpaket in jedem Tick ausführt.` },
  commands: { title: t`Befehle`, hint: t`Befehlsblöcke, Aufgaben und eingetippte Befehle.` },
  tasks: { title: t`Geplante Arbeit von Plugins`, hint: t`Die Verwaltung der Aufgaben, nicht die Plugins selbst.` },
  other: { title: t`Alles andere in Minecraft`, hint: t`Arbeit des Spiels, die sich nicht genauer zuordnen lässt.` },
}
