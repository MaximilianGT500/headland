import { join, relative } from 'node:path'
import { NEAREST, NOT_FOUND } from '../shared/finds.ts'
import { atLeast } from '../shared/software.ts'
import { m } from '../shared/speech.ts'
import type { Border, Found, Place, PlaceInput, PlacesState, Spot } from '../shared/types.ts'
import type { Database } from './db.ts'
import { missing, Refusal } from './errors.ts'
import { listIn } from './fence.ts'
import type { Live } from './live.ts'
import { type Compound, dig, numberIn, textIn } from './nbt.ts'
import { newId, type Servers } from './servers.ts'
import type { Stage } from './stage.ts'
import { inParallel } from './web.ts'
import { dimensionName, readFileNbt, type Worlds } from './worlds.ts'

const MOST = 300
const MOST_PLAYERS = 60
const PATIENCE = 25_000
const REPLY = new RegExp(`${NEAREST.source}|${NOT_FOUND.source}`)

interface Row {
  id: string
  title: string
  color: string
  world: string
  dimension: string
  x: number
  y: number | null
  z: number
  by_name: string
  at: number
}

const read = ({ by_name, ...row }: Row): Place => ({ ...row, by: by_name })

const posOf = (tag: unknown): [number, number, number] | null => {
  const list = tag instanceof Int32Array || Array.isArray(tag) ? Array.from(tag as ArrayLike<unknown>, Number) : []
  return list.length === 3 ? (list as [number, number, number]) : null
}

export function spotsIn(data: Compound, name: string, uuid: string): Spot[] {
  const spots: Spot[] = []
  const put = (kind: Spot['kind'], pos: [number, number, number] | null, dimension: unknown) => {
    if (pos) spots.push({ kind, name, uuid, dimension: dimensionName(dimension ?? 'minecraft:overworld'), x: pos[0], y: pos[1], z: pos[2] })
  }
  put('death', posOf(dig(data, 'LastDeathLocation', 'pos')), textIn(dig(data, 'LastDeathLocation', 'dimension')))
  const old = [data['SpawnX'], data['SpawnY'], data['SpawnZ']].map((tag) => numberIn(tag))
  put(
    'home',
    posOf(dig(data, 'respawn', 'pos')) ??
      (old.every((value) => value !== null && value !== undefined) ? (old as [number, number, number]) : null),
    textIn(dig(data, 'respawn', 'dimension')) ?? textIn(data['SpawnDimension']),
  )
  return spots
}

export type Places = ReturnType<typeof createPlaces>

export function createPlaces(tools: { db: Database; live: Live; servers: Servers; worlds: Worlds; stage: Stage }) {
  const { db, live, servers, worlds, stage } = tools
  const changed = (server: string) => live.changed(`servers/${server}/places`)
  const find = (server: string, id: string) => {
    const row = db.get<Row>('SELECT * FROM places WHERE server_id = ? AND id = ?', server, id)
    if (!row) throw missing(m`Diesen Ort`)
    return row
  }
  const whole = async (server: string, { y, ...place }: PlaceInput): Promise<PlaceInput> => ({
    ...place,
    y: y ?? (await worlds.heightAt(server, place.world, place.dimension, place.x, place.z)),
  })

  return {
    async state(server: string, world: string | null): Promise<PlacesState> {
      const unit = servers.need(server)
      const places = db.all<Row>('SELECT * FROM places WHERE server_id = ? ORDER BY title COLLATE NOCASE', server).map(read)
      const { playerData, active } = await worlds.placesOf(server).then(
        (found) => ({ playerData: found.playerData, active: found.world }),
        () => ({ playerData: '', active: '' }),
      )
      if (!playerData || (world && world !== active))
        return { places: places.filter((place) => !world || place.world === world), spots: [] }
      const known = db.all<{ uuid: string; name: string }>(
        'SELECT uuid, name FROM players WHERE server_id = ? ORDER BY last_at DESC LIMIT ?',
        unit.stored.id,
        MOST_PLAYERS,
      )
      const root = servers.folderOf(server)
      const files = new Set((await listIn(root, relative(root, playerData)).catch(() => [])).map(({ name }) => name))
      const spots: Spot[] = []
      await inParallel(
        known.filter(({ uuid }) => files.has(`${uuid}.dat`)),
        8,
        async ({ uuid, name }) => {
          const data = await readFileNbt(root, relative(root, join(playerData, `${uuid}.dat`)))
          if (data) spots.push(...spotsIn(data, name, uuid))
        },
      )
      return {
        places: places.filter((place) => place.world === active),
        spots: spots.sort((a, b) => a.name.localeCompare(b.name, 'de')),
      }
    },
    async add(server: string, wish: PlaceInput, by: string): Promise<Place> {
      servers.need(server)
      const { count } = db.get<{ count: number }>('SELECT count(*) AS count FROM places WHERE server_id = ?', server)!
      if (count >= MOST) throw new Refusal(409, m`Mehr als ${MOST} Orte merkt sich Headland nicht`)
      const place: Place = { ...(await whole(server, wish)), id: newId(10), by, at: Date.now() }
      db.run(
        'INSERT INTO places (id, server_id, title, color, world, dimension, x, y, z, by_name, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        place.id,
        server,
        place.title,
        place.color,
        place.world,
        place.dimension,
        place.x,
        place.y,
        place.z,
        by,
        place.at,
      )
      changed(server)
      return place
    },
    async change(server: string, id: string, wish: PlaceInput) {
      find(server, id)
      const place = await whole(server, wish)
      db.run(
        'UPDATE places SET title = ?, color = ?, world = ?, dimension = ?, x = ?, y = ?, z = ? WHERE server_id = ? AND id = ?',
        place.title,
        place.color,
        place.world,
        place.dimension,
        place.x,
        place.y,
        place.z,
        server,
        id,
      )
      changed(server)
    },
    remove(server: string, id: string): string {
      const { title } = find(server, id)
      db.run('DELETE FROM places WHERE server_id = ? AND id = ?', server, id)
      changed(server)
      return title
    },
    async find(server: string, wish: { kind: 'structure' | 'biome'; id: string; dimension: string; x: number; z: number }): Promise<Found> {
      const unit = stage.ready(server)
      if (!atLeast(unit.stored.version, '1.19')) throw new Refusal(409, m`Das geht ab Minecraft 1.19`)
      const line = `execute in ${wish.dimension} positioned ${wish.x} 64 ${wish.z} run locate ${wish.kind} ${wish.id}`
      const [answer] = await servers.ask(server, line, REPLY, REPLY, PATIENCE)
      if (!answer) throw new Refusal(503, m`Der Server hat nicht geantwortet. Vielleicht sucht er noch.`)
      const [, x, y, z, far] = NEAREST.exec(answer) ?? []
      if (x === undefined) throw new Refusal(404, m`Davon gibt es hier in der Nähe nichts`)
      return { x: Number(x), y: y === '~' ? null : Number(y), z: Number(z), far: Number(far) }
    },
    async fence(server: string, { dimension, x, z, size }: Border & { dimension: string }) {
      stage.ready(server)
      servers.send(server, `execute in ${dimension} run worldborder center ${x} ${z}`)
      servers.send(server, `execute in ${dimension} run worldborder set ${size}`)
      await worlds.saveNow(server)
    },
    async bring(server: string, player: string, to: { world: string; dimension: string; x: number; y: number | null; z: number }) {
      const unit = stage.ready(server)
      if (!unit.online.has(player)) throw new Refusal(409, m`${player} spielt gerade nicht`)
      const y = to.y ?? (await worlds.heightAt(server, to.world, to.dimension, to.x, to.z))
      if (y === null) throw new Refusal(409, m`Die Höhe an dieser Stelle ist noch nicht bekannt. Trag sie beim Ort ein.`)
      servers.send(server, `execute in ${to.dimension} run tp ${player} ${to.x + 0.5} ${y + (to.y === null ? 1 : 0)} ${to.z + 0.5}`)
    },
  }
}
