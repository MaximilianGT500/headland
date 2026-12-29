import { type Dirent, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Heap, Waste, Weight } from '../shared/storage.ts'

const MOST_PARTS = 6
const PROGRAM = new Set(['libraries', 'versions', 'cache', 'bundler', '.fabric', '.quilt', '.mixin.out', 'installer.jar'])
const REPORT = /^hs_err_pid\d+\.log$|^java_pid\d+\.hprof$|\.hprof$|^replay_pid\d+\.log$/

const listOf = (folder: string): Dirent[] => {
  try {
    return readdirSync(folder, { withFileTypes: true })
  } catch {
    return []
  }
}

function heapOf(entry: Dirent, inside: string): Heap {
  const { name } = entry
  if (name === 'logs') return 'logs'
  if (name === 'crash-reports' || REPORT.test(name)) return 'reports'
  if (name === 'mods' || name === 'plugins') return 'content'
  if (name === 'config' || name === 'defaultconfigs') return 'data'
  if (PROGRAM.has(name) || (entry.isFile() && name.endsWith('.jar'))) return 'program'
  if (entry.isDirectory() && listOf(inside).some((child) => child.name === 'level.dat' || child.name === 'region')) return 'worlds'
  return 'other'
}

export function weigh(folder: string): Weight {
  const total: Weight = { bytes: 0, files: 0 }
  const queue = [folder]
  for (let place = queue.pop(); place; place = queue.pop())
    for (const entry of listOf(place)) {
      const path = join(place, entry.name)
      if (entry.isDirectory()) queue.push(path)
      else if (entry.isFile()) {
        const info = statSync(path, { throwIfNoEntry: false })
        if (!info) continue
        total.bytes += info.size
        total.files++
      }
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
  const weightOf = (entry: Dirent, path: string): Weight =>
    entry.isDirectory() ? weigh(path) : { bytes: statSync(path, { throwIfNoEntry: false })?.size ?? 0, files: 1 }
  for (const entry of listOf(root)) {
    const path = join(root, entry.name)
    if (!entry.isDirectory() && !entry.isFile()) continue
    const heap = heapOf(entry, path)
    if (heap !== 'content') {
      add(heap, entry.name, weightOf(entry, path))
      continue
    }
    for (const child of listOf(path)) {
      const inside = join(path, child.name)
      if (child.isDirectory()) add('data', `${entry.name}/${child.name}`, weigh(inside))
      else if (child.isFile()) add('content', child.name, weightOf(child, inside))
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
  const look = (folder: string, wanted: (name: string) => boolean) => {
    for (const entry of listOf(folder)) {
      if (!entry.isFile() || !wanted(entry.name)) continue
      const path = join(folder, entry.name)
      const info = statSync(path, { throwIfNoEntry: false })
      if (!info || info.mtimeMs > before) continue
      total.bytes += info.size
      total.files++
      if (really) rmSync(path, { force: true })
    }
  }
  if (kind === 'logs') look(join(root, 'logs'), (name) => /\.log(?:\.gz)?$/.test(name) && name !== 'latest.log' && name !== 'debug.log')
  else {
    look(join(root, 'crash-reports'), () => true)
    look(root, (name) => REPORT.test(name))
  }
  return total
}
