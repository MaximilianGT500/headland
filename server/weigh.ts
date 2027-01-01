import { type Dirent, lstatSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Heap, Waste, Weight } from '../shared/storage.ts'
import { withinSync } from './fence.ts'

const MOST_PARTS = 6
const PROGRAM = new Set(['libraries', 'versions', 'cache', 'bundler', '.fabric', '.quilt', '.mixin.out', 'installer.jar'])
const REPORT = /^hs_err_pid\d+\.log$|^java_pid\d+\.hprof$|\.hprof$|^replay_pid\d+\.log$/

type Found = Dirent & { size: number; at: number }

const visit = (root: string, path: string, each: (entry: Found, drop: () => void) => void) => {
  const look = (place: string) => {
    const folder = dirname(place)
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const inside = join(folder, entry.name)
      const info = entry.isFile() ? lstatSync(inside, { throwIfNoEntry: false }) : null
      if (entry.isDirectory() || info?.isFile())
        each(Object.assign(entry, { size: info?.size ?? 0, at: info?.mtimeMs ?? 0 }), () => rmSync(inside, { force: true }))
    }
  }
  try {
    withinSync(root, join(path, '.halt'), look, { link: true })
  } catch {
    return
  }
}
const listOf = (root: string, path = ''): Found[] => {
  const found: Found[] = []
  visit(root, path, (entry) => found.push(entry))
  return found
}

function heapOf(entry: Found, root: string): Heap {
  const { name } = entry
  if (name === 'logs') return 'logs'
  if (name === 'crash-reports' || REPORT.test(name)) return 'reports'
  if (name === 'mods' || name === 'plugins') return 'content'
  if (name === 'config' || name === 'defaultconfigs') return 'data'
  if (PROGRAM.has(name) || (entry.isFile() && name.endsWith('.jar'))) return 'program'
  if (entry.isDirectory() && listOf(root, name).some((child) => child.name === 'level.dat' || child.name === 'region')) return 'worlds'
  return 'other'
}

export function weigh(root: string, start = ''): Weight {
  const total: Weight = { bytes: 0, files: 0 }
  const queue = [start]
  for (let place = queue.pop(); place !== undefined; place = queue.pop())
    for (const entry of listOf(root, place))
      if (entry.isDirectory()) queue.push(join(place, entry.name))
      else {
        total.bytes += entry.size
        total.files++
      }
  return total
}

export function weighServer(root: string): (Weight & { heap: Heap; parts: { name: string; bytes: number }[] })[] {
  const heaps = new Map<Heap, Weight & { parts: { name: string; bytes: number }[] }>()
  const add = (heap: Heap, name: string, { bytes, files }: Weight) => {
    const known = heaps.get(heap) ?? { bytes: 0, files: 0, parts: [] }
    known.bytes += bytes
    known.files += files
    if (bytes > 0) known.parts.push({ name, bytes })
    heaps.set(heap, known)
  }
  const weightOf = (entry: Found, path: string): Weight => (entry.isDirectory() ? weigh(root, path) : { bytes: entry.size, files: 1 })
  for (const entry of listOf(root)) {
    const heap = heapOf(entry, root)
    if (heap !== 'content') {
      add(heap, entry.name, weightOf(entry, entry.name))
      continue
    }
    for (const child of listOf(root, entry.name)) {
      const path = join(entry.name, child.name)
      if (child.isDirectory()) add('data', `${entry.name}/${child.name}`, weigh(root, path))
      else add('content', child.name, weightOf(child, path))
    }
  }
  return [...heaps]
    .map(([heap, { bytes, files, parts }]) => ({
      heap,
      bytes,
      files,
      parts: parts.sort((a, b) => b.bytes - a.bytes).slice(0, MOST_PARTS),
    }))
    .sort((a, b) => b.bytes - a.bytes)
}

export function wasteIn(root: string, kind: Exclude<Waste, 'drawings'>, before: number, really: boolean): Weight {
  const total: Weight = { bytes: 0, files: 0 }
  const sweep = (folder: string, wanted: (name: string) => boolean) =>
    visit(root, folder, (entry, drop) => {
      if (!entry.isFile() || !wanted(entry.name) || entry.at > before) return
      if (really) drop()
      total.bytes += entry.size
      total.files++
    })
  if (kind === 'logs') sweep('logs', (name) => /\.log(?:\.gz)?$/.test(name) && name !== 'latest.log' && name !== 'debug.log')
  else {
    sweep('crash-reports', () => true)
    sweep('', (name) => REPORT.test(name))
  }
  return total
}
