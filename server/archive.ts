import { openIn } from './fence.ts'
import { untar, untarInto } from './tar.ts'
import { openZipIn, unzip, unzipInto } from './zip.ts'

const TAR = /\.(?:tar|tgz|tar\.gz|tar\.zst)$/i

export const isArchive = (name: string) => /\.(?:zip|mrpack|jar|tar|tar\.gz|tgz|tar\.zst)$/i.test(name)

export const unpack = (path: string, target: string, onBytes?: (done: number, total: number) => void) =>
  TAR.test(path) ? untar(path, target, onBytes) : unzip(path, target, onBytes ? { onBytes } : {})

export async function unpackIn(
  root: string,
  path: string,
  target: string,
  onBytes?: (done: number, total: number) => void,
): Promise<number> {
  if (TAR.test(path)) {
    const file = await openIn(root, path)
    return untarInto(file, path, root, target, onBytes).finally(() => file.close())
  }
  const zip = await openZipIn(root, path)
  return unzipInto(zip, root, target, onBytes ? { onBytes } : {}).finally(() => zip.close())
}
