import { once } from 'node:events'
import { Readable, Transform } from 'node:stream'
import { m } from '../shared/speech.ts'
import type { Server, ServerDetail } from '../shared/types.ts'
import type { Bundles } from './bundle.ts'
import { reasonOf, Refusal } from './errors.ts'
import type { JobControl, Jobs } from './jobs.ts'
import type { Nodes } from './nodes.ts'
import { isUp, type Servers } from './servers.ts'
import type { Offers } from './offers.ts'
import type { Tasks } from './tasks.ts'

const STOP_WITHIN = 180
const TRIES = 10
export const SIZE = 'x-headland-size'

type Place = ReturnType<Nodes['holder']>

export function createMover({
  servers,
  nodes,
  jobs,
  bundles,
  offers,
  tasks,
}: {
  servers: Servers
  nodes: Nodes
  jobs: Jobs
  bundles: Bundles
  offers: Offers
  tasks: Tasks
}) {
  const stateAt = async (place: Place, id: string) =>
    place ? (await nodes.json<ServerDetail>(place, 'GET', `servers/${id}`)).state : servers.need(id).state
  const power = (place: Place, id: string, action: 'start' | 'stop') =>
    place ? nodes.json(place, 'POST', `servers/${id}/power`, { action }) : action === 'start' ? servers.start(id) : servers.stop(id)

  const rest = async (place: Place, id: string, signal: AbortSignal) => {
    const state = await stateAt(place, id)
    if (!isUp(state) && state !== 'sleeping' && state !== 'closed') return false
    await power(place, id, 'stop')
    for (let waited = 0; waited < STOP_WITHIN; waited++) {
      signal.throwIfAborted()
      const now = await stateAt(place, id)
      if (!isUp(now) && now !== 'sleeping' && now !== 'closed') return isUp(state)
      await new Promise((done) => setTimeout(done, 1000))
    }
    throw new Refusal(409, m`Der Server stoppt nicht`)
  }

  const load = async (place: Place, id: string, signal: AbortSignal): Promise<{ size: number; body: Readable }> => {
    if (!place) {
      const { size, body } = await bundles.pack(id)
      return { size, body: Readable.from(body, { objectMode: false, highWaterMark: 1024 * 1024 }) }
    }
    const answer = await nodes.call(place, 'GET', `node/bundle/${id}`, { signal })
    if (answer.statusCode === 200) return { size: Number(answer.headers[SIZE]), body: answer }
    answer.resume()
    throw new Refusal(409, m`${place.row.name} gibt den Server gerade nicht heraus`)
  }

  const startAgain = async (place: Place, id: string) => {
    for (let tries = 1; ; tries++)
      try {
        return void (await power(place, id, 'start'))
      } catch (error) {
        if (tries === TRIES) return console.error(reasonOf(error))
        await new Promise((done) => setTimeout(done, 1000))
      }
  }

  const carry = async (id: string, from: Place, to: Place, job: JobControl) => {
    const { size, body } = await load(from, id, job.signal)
    let done = 0
    const counted = new Transform({
      transform(chunk: Buffer, _encoding, next) {
        done += chunk.length
        job.step(m`Dateien werden übertragen`, size > 0 ? Math.min(1, done / size) : null)
        next(null, chunk)
      },
    })
    counted.on('error', () => undefined)
    body.on('error', (error) => counted.destroy(error))
    body.pipe(counted)
    try {
      if (to) await nodes.json<{ id: string }>(to, 'PUT', 'node/bundle', undefined, { signal: job.signal, stream: counted })
      else await bundles.unpack(counted)
    } finally {
      const ended = body.closed ? null : once(body, 'close').catch(() => undefined)
      counted.destroy()
      body.destroy()
      await ended
    }
  }

  return (id: string, name: string, from: Place, to: Place) =>
    jobs.start(id, m`${name} umziehen`, async (job) => {
      job.step(m`Der Server wird gestoppt`)
      const ran = await rest(from, id, job.signal)
      try {
        await carry(id, from, to, job)
      } catch (error) {
        if (ran) void startAgain(from, id)
        throw error
      }
      job.step(m`Am alten Ort wird aufgeräumt`)
      if (from) {
        await nodes.json(from, 'DELETE', `servers/${id}`)
        nodes.release(id)
      } else {
        tasks.forget(id)
        await offers.forget(id)
        await servers.remove(id, true)
      }
      if (to) nodes.adopt(to, await nodes.json<Server>(to, 'GET', `servers/${id}`))
      if (ran) await power(to, id, 'start')
    })
}
