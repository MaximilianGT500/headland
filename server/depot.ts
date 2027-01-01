import { createCipheriv, createDecipheriv, createHmac, randomBytes, scrypt } from 'node:crypto'
import { promisify } from 'node:util'
import { m } from '../shared/speech.ts'
import { openBox, type BoxPlace } from './box.ts'
import { Refusal } from './errors.ts'
import { openS3, type S3Place } from './s3.ts'

const derive = promisify(scrypt) as (phrase: string, salt: Buffer, length: number, options: object) => Promise<Buffer>
const COST = { N: 32768, r: 8, p: 1, maxmem: 96 * 1024 * 1024 }
const SIGN = 'headland.json'
const TRIES = 4
const NONCE = 12
const TAG = 16

export interface Shelf {
  list(path: string): Promise<Map<string, number>>
  folders(): Promise<string[]>
  put(path: string, data: Buffer): Promise<void>
  get(path: string): Promise<Buffer | null>
  remove(path: string): Promise<void>
  print(): string | null
  close(): void
}

export type Place = (S3Place | BoxPlace) & { key: string | null }

export interface Depot extends Shelf {
  sealed: boolean
  blockName(hash: string): string
}

interface Sign {
  version: 1
  salt: string | null
  check: string | null
}

export function seal(key: Buffer, path: string, data: Buffer): Buffer {
  const nonce = randomBytes(NONCE)
  const cipher = createCipheriv('aes-256-gcm', key, nonce).setAAD(Buffer.from(path))
  return Buffer.concat([nonce, cipher.update(data), cipher.final(), cipher.getAuthTag()])
}

export function unseal(key: Buffer, path: string, data: Buffer): Buffer {
  try {
    if (data.length < NONCE + TAG) throw new RangeError()
    const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, NONCE), { authTagLength: TAG })
      .setAAD(Buffer.from(path))
      .setAuthTag(data.subarray(data.length - TAG))
    return Buffer.concat([cipher.update(data.subarray(NONCE, data.length - TAG)), cipher.final()])
  } catch {
    throw new Refusal(409, m`Die Passphrase passt nicht zu den Backups dort, oder sie sind beschädigt`)
  }
}

const patient = async <T>(work: () => Promise<T>): Promise<T> => {
  for (let count = 1; ; count++)
    try {
      return await work()
    } catch (error) {
      if (count >= TRIES || (error instanceof Refusal && error.status !== 502)) throw error
      await new Promise((done) => setTimeout(done, 300 * 4 ** (count - 1)))
    }
}

const openShelf = (place: Place): Shelf => (place.kind === 's3' ? openS3(place) : openBox(place))

export function openDepot(place: Place): Depot {
  const shelf = openShelf(place)
  const key = place.key ? Buffer.from(place.key, 'base64') : null
  return {
    ...shelf,
    sealed: key !== null,
    list: (path) => patient(() => shelf.list(path)),
    folders: () => patient(() => shelf.folders()),
    put: (path, data) => patient(() => shelf.put(path, key ? seal(key, path, data) : data)),
    async get(path) {
      const data = await patient(() => shelf.get(path))
      return data && key ? unseal(key, path, data) : data
    },
    remove: (path) => patient(() => shelf.remove(path)),
    blockName: (hash) => {
      const name = key ? createHmac('sha256', key).update(hash).digest('hex') : hash
      return `blocks/${name.slice(0, 2)}/${name.slice(2)}`
    },
  }
}

export async function prepare(wish: Place, phrase: string, kept: string | null): Promise<Place> {
  const shelf = openShelf(wish)
  try {
    const probe = `headland-probe-${randomBytes(6).toString('hex')}`
    await shelf.put(probe, Buffer.from('Headland'))
    const back = await shelf.get(probe)
    await shelf.remove(probe)
    if (back?.toString() !== 'Headland') throw new Refusal(502, m`Was dort ankommt, lässt sich nicht wieder lesen`)
    const place = { ...wish, ...(wish.kind === 'sftp' ? { print: shelf.print() ?? '' } : {}) } as Place
    const text = await shelf.get(SIGN)
    const sign = text ? (JSON.parse(text.toString('utf8')) as Sign) : null
    const opens = (key: Buffer) => {
      try {
        unseal(key, SIGN, Buffer.from(sign!.check!, 'base64'))
        return true
      } catch {
        return false
      }
    }
    if (sign?.salt && !phrase && kept && opens(Buffer.from(kept, 'base64'))) return { ...place, key: kept }
    if (sign?.salt && !phrase)
      throw new Refusal(409, m`Die Backups dort sind verschlüsselt`, {
        phrase: m`Die Backups dort sind verschlüsselt. Trag die Passphrase ein.`,
      })
    if (sign && !sign.salt && phrase)
      throw new Refusal(409, m`Dort liegen schon unverschlüsselte Backups`, {
        phrase: m`Dort liegen schon unverschlüsselte Backups. Nimm einen anderen Ordner oder lass die Passphrase leer.`,
      })
    if (!phrase) {
      if (!sign) await shelf.put(SIGN, Buffer.from(JSON.stringify({ version: 1, salt: null, check: null } satisfies Sign)))
      return { ...place, key: null }
    }
    const salt = sign?.salt ? Buffer.from(sign.salt, 'base64') : randomBytes(16)
    const key = await derive(phrase, salt, 32, COST)
    if (sign && !opens(key))
      throw new Refusal(409, m`Die Passphrase stimmt nicht`, { phrase: m`Damit lassen sich die Backups dort nicht öffnen` })
    if (!sign)
      await shelf.put(
        SIGN,
        Buffer.from(
          JSON.stringify({
            version: 1,
            salt: salt.toString('base64'),
            check: seal(key, SIGN, Buffer.from('headland')).toString('base64'),
          } satisfies Sign),
        ),
      )
    return { ...place, key: key.toString('base64') }
  } finally {
    shelf.close()
  }
}
