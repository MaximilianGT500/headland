import { chmodSync, chownSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { makeFolders, PRIVATE, type Config } from './config.ts'

function own(path: string, uid: number, gid: number) {
  const info = statSync(path, { throwIfNoEntry: false })
  if (!info || (info.uid === uid && info.gid === gid)) return
  chownSync(path, uid, gid)
  if (info.isDirectory()) for (const name of readdirSync(path)) own(join(path, name), uid, gid)
}

function handOver(config: Config) {
  makeFolders(config)
  own(config.data, config.uid, config.gid)
  const socket = config.docker.startsWith('unix://') ? statSync(new URL(config.docker).pathname, { throwIfNoEntry: false }) : undefined
  process.setgroups!([config.gid, ...(socket?.isSocket() ? [socket.gid] : [])])
  process.setgid!(config.gid)
  process.setuid!(config.uid)
}

export function stepDown(config: Config) {
  if (process.getuid?.() === 0 && config.uid !== 0) handOver(config)
  const owner = statSync(config.data, { throwIfNoEntry: false })?.uid
  if (owner !== undefined && owner === process.getuid?.()) chmodSync(config.data, PRIVATE)
}
