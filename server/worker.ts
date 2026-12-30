import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { parentPort } from 'node:worker_threads'
import { packText } from '../shared/speech.ts'
import { heightsOf, outsideOf, packLayers, paintRegion, shrink, spliceRegion, trimRegion } from './anvil.ts'
import { checkBlocks, fingerprint, hashFile, restoreFile, storeFile } from './blocks.ts'
import { textOf } from './errors.ts'
import { drawPicture, spacesIn } from './pictures/paint.ts'
import { encodePng } from './png.ts'
import { countPlayers, countRegion, findStock, sumStock } from './stockroom.ts'
import { wasteIn, weigh, weighServer } from './weigh.ts'

const SIDE = 512

function paintTile(region: string, roofed: boolean, target: string): boolean {
  const painted = paintRegion(readFileSync(region), roofed, outsideOf(region))
  const { pixels, chunks, tops, shine } = painted
  mkdirSync(dirname(target), { recursive: true })
  for (const [name, body] of [
    [`${target}.klein.png`, encodePng(shrink(pixels, SIDE, 4), SIDE / 4)],
    [`${target}.hoch.png`, encodePng(heightsOf(pixels, tops, shine), SIDE)],
    [`${target}.schicht`, packLayers(painted)],
    [`${target}.png`, encodePng(pixels, SIDE)],
  ] as const) {
    writeFileSync(`${name}.neu`, body)
    renameSync(`${name}.neu`, name)
  }
  return chunks > 0
}

const tasks = {
  storeFile,
  restoreFile,
  checkBlocks,
  hashFile,
  fingerprint,
  paintTile,
  spliceRegion,
  trimRegion,
  weigh,
  weighServer,
  wasteIn,
  drawPicture,
  spacesIn,
  countRegion,
  countPlayers,
  sumStock,
  findStock,
}

export type Tasks = typeof tasks

parentPort?.on('message', ({ id, name, input }: { id: number; name: keyof Tasks; input: unknown[] }) => {
  try {
    const value = (tasks[name] as (...input: unknown[]) => unknown)(...input)
    parentPort!.postMessage({ id, value })
  } catch (error) {
    parentPort!.postMessage({ id, error: packText(textOf(error)) })
  }
})
