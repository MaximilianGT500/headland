import { Agent, request, type IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { m, type Text } from '../shared/speech.ts'
import { Spoken } from './errors.ts'

const API = '/v1.44'

export class DockerError extends Spoken {
  readonly status: number

  constructor(status: number, text: Text) {
    super(text)
    this.status = status
  }
}

export class CommandError extends Spoken {
  readonly code: number
  readonly output: string

  constructor(code: number, output: string) {
    const lines = output.split('\n').filter((line) => /[a-z]/i.test(line))
    super(lines.findLast((line) => line.startsWith('ERROR')) ?? (lines.slice(-2).join(' ') || m`Der Befehl endete mit Code ${code}`))
    this.code = code
    this.output = output
  }
}

export interface ContainerSpec {
  Image: string
  Cmd: string[]
  User?: string
  WorkingDir?: string
  Env?: string[]
  Labels?: Record<string, string>
  OpenStdin?: boolean
  AttachStdin?: boolean
  StdinOnce?: boolean
  Tty?: boolean
  StopTimeout?: number
  Entrypoint?: string[]
  ExposedPorts?: Record<string, object>
  HostConfig: Record<string, unknown>
  NetworkingConfig?: { EndpointsConfig: Record<string, { Aliases?: string[] }> }
}

export interface ContainerInfo {
  Id: string
  Image: string
  Created: string
  State: { Status: string; Running: boolean; OOMKilled: boolean; ExitCode: number; StartedAt: string; FinishedAt: string; Pid: number }
  Config: { Labels: Record<string, string>; Image: string }
  HostConfig: { NetworkMode: string; Memory: number }
  Mounts: { Type: string; Source: string; Destination: string }[]
  NetworkSettings: { Networks: Record<string, { IPAddress: string }> }
}

export interface RawStats {
  cpu_stats: { cpu_usage: { total_usage: number } }
  memory_stats: { usage?: number; limit?: number; stats?: Record<string, number> }
  networks?: Record<string, { rx_bytes: number; tx_bytes: number }>
}

interface Call {
  body?: unknown
  query?: Record<string, string | number | boolean | undefined>
  signal?: AbortSignal | undefined
  headers?: Record<string, string>
}

export type Docker = ReturnType<typeof createDocker>

export async function* jsonLines<T>(stream: AsyncIterable<Buffer>): AsyncGenerator<T> {
  let rest = ''
  for await (const chunk of stream) {
    rest += chunk.toString('utf8')
    let end: number
    while ((end = rest.indexOf('\n')) >= 0) {
      const line = rest.slice(0, end).trim()
      rest = rest.slice(end + 1)
      if (line) yield JSON.parse(line) as T
    }
  }
}

export function demux(onOutput: (chunk: Buffer, wrong: boolean) => void) {
  let rest: Buffer = Buffer.alloc(0)
  return (chunk: Buffer) => {
    let data = rest.length > 0 ? Buffer.concat([rest, chunk]) : chunk
    while (data.length >= 8) {
      const size = data.readUInt32BE(4)
      if (data.length < 8 + size) break
      onOutput(data.subarray(8, 8 + size), data[0] === 2)
      data = data.subarray(8 + size)
    }
    rest = data.length > 0 ? Buffer.from(data) : data
  }
}

export function createDocker(address: string) {
  const agent = new Agent({ keepAlive: true, maxSockets: 64 })
  const url = new URL(address)
  const target = url.protocol === 'unix:' ? { socketPath: url.pathname } : { host: url.hostname, port: Number(url.port || 2375) }

  const pathOf = (path: string, query: Call['query'] = {}) => {
    const search = new URLSearchParams(
      Object.entries(query).flatMap(([key, value]) => (value === undefined ? [] : [[key, String(value)] as [string, string]])),
    )
    return `${API}${path}${search.size > 0 ? `?${search}` : ''}`
  }

  const open = (method: string, path: string, { body, query, signal, headers }: Call = {}) =>
    new Promise<IncomingMessage>((done, fail) => {
      const payload = body === undefined ? undefined : JSON.stringify(body)
      const call = request(
        {
          ...target,
          agent,
          method,
          path: pathOf(path, query),
          headers: { ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}), ...headers },
          ...(signal ? { signal } : {}),
        },
        done,
      )
      call.on('error', (error: NodeJS.ErrnoException) =>
        fail(
          error.code === 'ENOENT' || error.code === 'ECONNREFUSED'
            ? new DockerError(0, m`Docker ist nicht erreichbar. Läuft der Dienst, und ist der Socket eingebunden?`)
            : error.code === 'EACCES'
              ? new DockerError(0, m`Der Zugriff auf Docker ist nicht erlaubt. Prüf die Rechte des Sockets.`)
              : error,
        ),
      )
      call.end(payload)
    })

  const textOf = async (response: IncomingMessage) => {
    const parts: Buffer[] = []
    for await (const part of response) parts.push(part as Buffer)
    return Buffer.concat(parts).toString('utf8')
  }

  const failure = (status: number, text: string) => {
    let message = text
    try {
      message = (JSON.parse(text) as { message?: string }).message ?? text
    } catch {
      message = text
    }
    return new DockerError(status, message.trim() || m`Docker antwortet mit ${status}`)
  }

  const stream = async (method: string, path: string, call: Call = {}) => {
    const response = await open(method, path, call)
    if ((response.statusCode ?? 500) >= 400) throw failure(response.statusCode ?? 500, await textOf(response))
    return response
  }

  const ask = async <T>(method: string, path: string, call: Call = {}): Promise<T> => {
    const text = await textOf(await stream(method, path, call))
    return (text ? JSON.parse(text) : undefined) as T
  }

  const hijack = (path: string, { query, body }: Pick<Call, 'query' | 'body'>) =>
    new Promise<Duplex>((done, fail) => {
      const payload = body === undefined ? '' : JSON.stringify(body)
      const call = request({
        ...target,
        method: 'POST',
        path: pathOf(path, query),
        headers: {
          connection: 'Upgrade',
          upgrade: 'tcp',
          ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
        },
      })
      call.on('upgrade', (_response, socket, head) => {
        socket.setTimeout(0)
        if (head.length > 0) socket.unshift(head)
        done(socket)
      })
      call.on('response', (response) => {
        void textOf(response).then((text) => fail(failure(response.statusCode ?? 500, text)), fail)
      })
      call.on('error', fail)
      call.end(payload)
    })

  const orNull = <T>(work: Promise<T>) =>
    work.catch((error: unknown) => {
      if (error instanceof DockerError && error.status === 404) return null
      throw error
    })

  return {
    version: () => ask<{ Version: string; Os: string; Arch: string }>('GET', '/version'),
    info: () => ask<{ NCPU: number; MemTotal: number; OperatingSystem: string }>('GET', '/info'),

    image: (name: string) => orNull(ask<{ Id: string }>('GET', `/images/${encodeURIComponent(name)}/json`)),
    async pull(name: string, onProgress: (text: string, share: number | null) => void, signal?: AbortSignal) {
      const [image, tag = 'latest'] = name.includes('@') ? [name, ''] : splitTag(name)
      const layers = new Map<string, { current: number; total: number }>()
      const response = await stream('POST', '/images/create', { query: { fromImage: image, tag: tag || undefined }, signal })
      for await (const event of jsonLines<{
        status?: string
        id?: string
        error?: string
        progressDetail?: { current?: number; total?: number }
      }>(response)) {
        if (event.error) throw new DockerError(500, event.error)
        if (event.id && event.progressDetail?.total && event.status === 'Downloading')
          layers.set(event.id, { current: event.progressDetail.current ?? 0, total: event.progressDetail.total })
        const all = [...layers.values()]
        const total = all.reduce((sum, layer) => sum + layer.total, 0)
        onProgress(event.status ?? '', total > 0 ? all.reduce((sum, layer) => sum + layer.current, 0) / total : null)
      }
    },

    container: (id: string) => orNull(ask<ContainerInfo>('GET', `/containers/${id}/json`)),
    containers: (label: string) =>
      ask<{ Id: string }[]>('GET', '/containers/json', {
        query: { all: true, filters: JSON.stringify({ label: [label] }) },
      }),
    create: (name: string, spec: ContainerSpec) => ask<{ Id: string }>('POST', '/containers/create', { query: { name }, body: spec }),
    start: (id: string) => ask<void>('POST', `/containers/${id}/start`),
    stop: (id: string, seconds: number) => ask<void>('POST', `/containers/${id}/stop`, { query: { t: seconds } }),
    kill: (id: string) => ask<void>('POST', `/containers/${id}/kill`),
    remove: (id: string) => orNull(ask<void>('DELETE', `/containers/${id}`, { query: { force: true, v: true } })),
    wait: (id: string, signal?: AbortSignal) => ask<{ StatusCode: number }>('POST', `/containers/${id}/wait`, { signal }),
    stats: (id: string) => ask<RawStats>('GET', `/containers/${id}/stats`, { query: { stream: false, 'one-shot': true } }),
    limit: (id: string, limits: { Memory?: number; MemorySwap?: number; NanoCpus?: number; CpusetCpus?: string }) =>
      ask<void>('POST', `/containers/${id}/update`, { body: limits }),

    async logs(id: string, tail: number): Promise<string> {
      const parts: Buffer[] = []
      const collect = demux((chunk) => parts.push(Buffer.from(chunk)))
      for await (const chunk of await stream('GET', `/containers/${id}/logs`, { query: { stdout: true, stderr: true, tail } }))
        collect(chunk as Buffer)
      return Buffer.concat(parts).toString('utf8')
    },

    attach: (id: string) => hijack(`/containers/${id}/attach`, { query: { stream: true, stdin: true, stdout: true, stderr: true } }),

    async *run(
      container: string,
      command: string[],
      { env = [], input, signal }: { env?: string[]; input?: AsyncIterable<Buffer> | Iterable<Buffer>; signal?: AbortSignal } = {},
    ): AsyncGenerator<Buffer, void> {
      signal?.throwIfAborted()
      const { Id } = await ask<{ Id: string }>('POST', `/containers/${container}/exec`, {
        body: { AttachStdin: Boolean(input), AttachStdout: true, AttachStderr: true, Tty: false, Env: env, Cmd: command },
      })
      const socket = await hijack(`/exec/${Id}/start`, { body: { Detach: false, Tty: false } })
      const abort = () => socket.destroy()
      signal?.addEventListener('abort', abort, { once: true })
      const drained = () =>
        new Promise<void>((done) => {
          const go = () => {
            socket.off('drain', go).off('close', go)
            done()
          }
          socket.on('drain', go).on('close', go)
        })
      const feed = async () => {
        for await (const part of input ?? []) {
          if (socket.destroyed) return
          if (!socket.write(part)) await drained()
        }
        if (input) socket.end()
      }
      const fed = feed().catch((error: unknown) => {
        socket.destroy()
        return error
      })
      const complaints: Buffer[] = []
      const ready: Buffer[] = []
      const sort = demux((chunk, wrong) => (wrong ? complaints : ready).push(Buffer.from(chunk)))
      try {
        for await (const chunk of socket) {
          sort(chunk as Buffer)
          yield* ready.splice(0)
        }
      } catch (error) {
        const problem = await fed
        throw signal?.aborted ? signal.reason : (problem ?? error)
      } finally {
        signal?.removeEventListener('abort', abort)
        socket.destroy()
      }
      signal?.throwIfAborted()
      const problem = await fed
      if (problem) throw problem
      for (let look = 0; ; look++) {
        const { Running, ExitCode } = await ask<{ Running: boolean; ExitCode: number | null }>('GET', `/exec/${Id}/json`)
        if (!Running || look > 50) {
          if (ExitCode !== 0) throw new CommandError(ExitCode ?? -1, Buffer.concat(complaints).toString('utf8').trim())
          return
        }
        await new Promise((done) => setTimeout(done, 20))
      }
    },

    async network(name: string, closed = false) {
      const found = await orNull(ask<{ Id: string }>('GET', `/networks/${encodeURIComponent(name)}`))
      if (found) return
      await ask('POST', '/networks/create', {
        body: { Name: name, Driver: 'bridge', Internal: closed, Options: { 'com.docker.network.bridge.enable_icc': 'true' } },
      }).catch((error: unknown) => {
        if (!(error instanceof DockerError && error.status === 409)) throw error
      })
    },
  }
}

export function splitTag(name: string): [string, string] {
  const colon = name.lastIndexOf(':')
  return colon > name.lastIndexOf('/') ? [name.slice(0, colon), name.slice(colon + 1)] : [name, 'latest']
}
