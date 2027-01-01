import { chmodSync, closeSync, constants, existsSync, lchownSync, lstatSync, openSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { makeFolders, PRIVATE, type Config } from './config.ts'

const { O_DIRECTORY = 0, O_NOFOLLOW = 0, O_RDONLY } = constants
const HELD = '/proc/self/fd'
const HOLDS = process.platform === 'linux' && existsSync(HELD)

function own(path: string, uid: number, gid: number) {
  const info = lstatSync(path, { throwIfNoEntry: false })
  if (!info || (info.uid === uid && info.gid === gid)) return
  lchownSync(path, uid, gid)
  if (info.isDirectory()) ownInside(path, uid, gid)
}

function ownInside(path: string, uid: number, gid: number) {
  const folder = openSync(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
  const place = HOLDS ? `${HELD}/${folder}` : path
  try {
    for (const name of readdirSync(place))
      try {
        own(join(place, name), uid, gid)
      } catch (error) {
        console.error(`${name}:`, error)
      }
  } finally {
    closeSync(folder)
  }
}

function handOver(config: Config) {
  makeFolders(config)
  for (const path of [config.data, ...Object.values(config.folders)]) own(realpathSync(path), config.uid, config.gid)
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
