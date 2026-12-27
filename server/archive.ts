import { untar } from './tar.ts'
import { unzip } from './zip.ts'

export const isArchive = (name: string) => /\.(?:zip|mrpack|jar|tar|tar\.gz|tgz|tar\.zst)$/i.test(name)

export const unpack = (path: string, target: string, onBytes?: (done: number, total: number) => void) =>
  /\.(?:tar|tgz|tar\.gz|tar\.zst)$/i.test(path) ? untar(path, target, onBytes) : unzip(path, target, onBytes ? { onBytes } : {})
