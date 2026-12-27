import { readdir, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import type { Person } from './people.ts'

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
export const NAP = 10 * MINUTE

export const ONLINE: { server: 'survival' | 'creative'; name: Person; minutes: number }[] = [
  { server: 'survival', name: 'Emi', minutes: 96 },
  { server: 'survival', name: 'Mia', minutes: 48 },
  { server: 'creative', name: 'Emily', minutes: 33 },
  { server: 'survival', name: 'Lea', minutes: 21 },
]

export const loadOf = (players: number) => 8 + players * 2.6
export const coresOf = (load: number) => 0.08 + load / 45
export const memoryShareOf = (load: number) => 0.58 + load / 200

export const clockOf = (at: number) => new Date(at).toTimeString().slice(0, 8)

export function lastRestart(now = Date.now()): number {
  const morning = new Date(now).setHours(4, 1, 20, 0)
  return morning > now - 3 * HOUR ? morning - DAY : morning
}

export function createLot(seed: number) {
  let value = seed
  return () => (value = (value * 48271) % 2147483647) / 2147483647
}

export async function age(folder: string, now: number, lot = createLot(1207)) {
  for (const entry of (await readdir(folder, { withFileTypes: true })).toSorted((a, b) => a.name.localeCompare(b.name))) {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) await age(path, now, lot)
    const recent = /(?:region|playerdata|entities|poi|stats|\.dat$|usercache)/.test(path)
    const at = new Date(now - (recent ? 4 * MINUTE + lot() * 50 * MINUTE : HOUR + lot() ** 2 * 70 * DAY))
    await utimes(path, at, at)
  }
}
