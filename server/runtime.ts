import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { z } from 'zod'
import type { JvmProfile } from '../shared/software.ts'
import { inner, m, type Text, type Value } from '../shared/speech.ts'
import type { ExtraPort } from '../shared/types.ts'
import type { Config } from './config.ts'
import { demux, DockerError, type ContainerSpec, type Docker } from './docker.ts'
import { Refusal, Spoken } from './errors.ts'
import { readTextIn, removeIn, writeIn } from './fence.ts'
import type { JobControl } from './jobs.ts'
import type { Launch } from './software.ts'

export const LABEL = 'gg.headland.server'
export const NETWORK = 'headland'
const QUIET = 'headland-probe'
export const INNER_PORT = 25565
export const containerOf = (server: string) => `headland-${server}`

const AGENT = resolve(import.meta.dirname, '../agent/messen.jar')

const STEADY = [
  '-XX:+UseG1GC',
  '-XX:+UnlockExperimentalVMOptions',
  '-XX:G1HeapRegionSize=8M',
  '-XX:G1NewSizePercent=30',
  '-XX:G1MaxNewSizePercent=40',
  '-XX:G1MixedGCCountTarget=4',
  '-XX:G1MixedGCLiveThresholdPercent=90',
  '-XX:G1RSetUpdatingPauseTimePercent=5',
  '-XX:G1ReservePercent=20',
  '-XX:InitiatingHeapOccupancyPercent=15',
  '-XX:MaxTenuringThreshold=1',
  '-XX:SurvivorRatio=32',
]
const TUNED = ['-XX:+AlwaysPreTouch', '-XX:+DisableExplicitGC', '-XX:+PerfDisableSharedMem']

export const heapFor = (memory: number) => memory - Math.min(1536, Math.max(384, Math.round(memory * 0.25)))

export const splitFlags = (text: string) => [...text.matchAll(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)].map(([part]) => part.replace(/["']/g, ''))

export interface Start {
  java: number
  memory: number
  profile: JvmProfile
  flags: string
  launch: Launch
  proxy: boolean
}

export function javaCommand({ java, memory, profile, flags, launch, proxy }: Start): string[] {
  const heap = heapFor(memory)
  const collector =
    profile === 'short' && java >= 21
      ? ['-XX:+UseZGC', ...(java < 23 ? ['-XX:+ZGenerational'] : []), ...TUNED]
      : profile === 'plain'
        ? []
        : [...STEADY, ...TUNED]
  return [
    'java',
    `-Xms${heap}M`,
    `-Xmx${heap}M`,
    ...collector,
    ...(java >= 25 && profile !== 'plain' ? ['-XX:+UseCompactObjectHeaders'] : []),
    '-Dfile.encoding=UTF-8',
    '-Duser.home=/server',
    '-Dterminal.jline=false',
    '-Dterminal.ansi=true',
    '-Dlog4j2.formatMsgNoLookups=true',
    '-javaagent:/headland/messen.jar=/headland/stand',
    ...splitFlags(flags),
    ...(launch.kind === 'args' ? [`@${launch.file}`] : ['-jar', launch.file]),
    ...(proxy ? [] : ['nogui']),
  ]
}

const value: z.ZodType<Value> = z.lazy(() => z.union([spoken, z.number(), z.null()]))
export const spoken: z.ZodType<Text> = z.lazy(() =>
  z.union([
    z.string(),
    z.object({ key: z.string(), values: z.array(value) }),
    z.object({ n: z.number(), one: z.string(), many: z.string() }),
    z.object({ share: z.number(), digits: z.number().int().min(0).max(20) }),
    z.object({ ms: z.number(), form: z.enum(['ago', 'ahead']).optional() }),
    z.object({ at: z.number(), form: z.enum(['date', 'time', 'moment']) }),
    z.object({ bytes: z.number().nullable() }),
    z.object({ list: z.array(value), by: z.string().optional(), and: z.boolean().optional() }),
    z.object({ text: z.string() }),
  ]),
)
export async function readPaper<T>(root: string, path: string, shape: z.ZodType<T>, most = 512 * 1024): Promise<T | null> {
  try {
    return shape.safeParse(JSON.parse(await readTextIn(root, path, most))).data ?? null
  } catch {
    return null
  }
}

export const innerPath = (source: string) => {
  const drive = /^([A-Za-z]):[\\/]/.exec(source)?.[1]
  return drive ? `/run/desktop/mnt/host/${drive.toLowerCase()}/${source.slice(3).replaceAll('\\', '/')}` : source
}

const ownContainer = () => /\/containers\/([\da-f]{64})\//.exec(readFileSync('/proc/self/mountinfo', 'utf8'))?.[1] ?? hostname()

export type Runtime = ReturnType<typeof createRuntime>

export function createRuntime(config: Config, docker: Docker) {
  let hostData: string | null = config.hostData || null
  let ownImage: string | null = null
  let onHostNetwork = true

  const lookAtSelf = async () => {
    if (!existsSync('/.dockerenv')) {
      hostData ??= config.data
      return
    }
    const self = await docker.container(ownContainer())
    ownImage = self?.Config.Image ?? null
    onHostNetwork = self?.HostConfig.NetworkMode === 'host'
    if (hostData) return
    if (!self)
      throw new Spoken(m`Headland findet seinen eigenen Container nicht. Trag mit DATA_HOST_DIR ein, wo die Daten auf dem Rechner liegen.`)
    const mount = self.Mounts.filter(({ Destination }) => config.data === Destination || config.data.startsWith(`${Destination}/`)).sort(
      (a, b) => b.Destination.length - a.Destination.length,
    )[0]
    if (!mount) throw new Spoken(m`${config.data} ist nicht eingebunden. Trag in der compose.yaml ein Verzeichnis wie ./data:/data ein.`)
    hostData = join(innerPath(mount.Source), relative(mount.Destination, config.data))
  }

  const hostPath = (path: string) => join(hostData ?? config.data, relative(config.data, path))
  const imageFor = (java: number) => config.javaImage.replace('{java}', String(java))

  const ensureImage = async (image: string, job: JobControl | null, step: Text = m`Java wird geladen`) => {
    if (await docker.image(image)) return
    job?.step(step)
    try {
      await docker.pull(image, (_text, share) => job?.step(step, share), job?.signal)
    } catch (error) {
      if (error instanceof DockerError) throw new Refusal(502, m`Das Image ${image} lässt sich nicht laden: ${inner(error.text)}`)
      throw error
    }
  }

  const base = (id: string, memory: number, folder = join(config.folders.servers, id)) => ({
    User: `${config.uid}:${config.gid}`,
    WorkingDir: '/server',
    HostConfig: {
      Binds: [`${hostPath(folder)}:/server`, `${hostPath(join(config.folders.run, id))}:/headland`],
      Memory: memory * 1024 * 1024,
      MemorySwap: memory * 1024 * 1024,
      PidsLimit: 4096,
      Init: true,
      ReadonlyRootfs: true,
      Tmpfs: { '/tmp': 'rw,exec,nosuid,nodev,size=512m' },
      CapDrop: ['ALL'],
      SecurityOpt: ['no-new-privileges:true'],
      LogConfig: { Type: 'local', Config: { 'max-size': '4m', 'max-file': '2' } },
      NetworkMode: NETWORK,
    } as Record<string, unknown>,
  })

  const limits = ({ cpus, cores }: { cpus: number; cores: string }) => ({
    ...(cpus > 0 ? { NanoCpus: Math.round(cpus * 1e9) } : {}),
    ...(cores ? { CpusetCpus: cores } : {}),
  })
  const instrument = async (id: string) => {
    const run = join(config.folders.run, id)
    await mkdir(run, { recursive: true })
    await removeIn(run, 'messen.jar')
    await writeIn(run, 'messen.jar', await readFile(AGENT), { mode: 0o644 })
  }

  return {
    async prepare() {
      await docker.network(NETWORK)
      await lookAtSelf()
      for (const { Id } of await docker.containers(`${LABEL}.setup`)) await docker.remove(Id)
    },
    imageFor,
    ensureImage,
    hostPath,
    ownImage: () => ownImage,
    canListen: () => ownImage === null || onHostNetwork,

    async create(input: {
      id: string
      start: Start
      port: number | null
      extraPorts: ExtraPort[]
      cpus: number
      cores: string
    }): Promise<string> {
      await instrument(input.id)
      const ports = [
        ...(input.port === null ? [] : [{ outside: input.port, inside: `${INNER_PORT}/tcp` }]),
        ...input.extraPorts.map((entry) => ({ outside: entry.port, inside: `${entry.port}/${entry.protocol}` })),
      ]
      const spec = base(input.id, input.start.memory)
      const { Id } = await docker.create(containerOf(input.id), {
        ...spec,
        Image: imageFor(input.start.java),
        Cmd: javaCommand(input.start),
        Env: [`TZ=${config.zone}`, 'HOME=/server', 'LC_ALL=C.UTF-8'],
        Labels: { [LABEL]: input.id },
        OpenStdin: true,
        AttachStdin: true,
        StdinOnce: false,
        Tty: false,
        StopTimeout: 60,
        ExposedPorts: Object.fromEntries(ports.map(({ inside }) => [inside, {}])),
        HostConfig: {
          ...spec.HostConfig,
          PortBindings: Object.fromEntries(
            ports.map(({ inside }) => [
              inside,
              ports.filter((port) => port.inside === inside).map(({ outside }) => ({ HostPort: String(outside) })),
            ]),
          ),
          ...limits(input),
        },
      } satisfies ContainerSpec)
      return Id
    },

    async probe(
      input: { id: string; folder: string; start: Start; cpus: number; cores: string; closed: boolean },
      onChunk: (chunk: Buffer) => void,
      signal: AbortSignal,
    ) {
      const { id, folder, start, closed } = input
      const run = `${id}-probe`
      await instrument(run)
      if (closed) await docker.network(QUIET, true)
      const spec = base(run, start.memory, folder)
      await docker.remove(containerOf(run))
      const { Id } = await docker.create(containerOf(run), {
        ...spec,
        Image: imageFor(start.java),
        Cmd: javaCommand(start),
        Env: [`TZ=${config.zone}`, 'HOME=/server', 'LC_ALL=C.UTF-8'],
        Labels: { [`${LABEL}.setup`]: id },
        OpenStdin: true,
        HostConfig: { ...spec.HostConfig, ...limits(input), NetworkMode: closed ? QUIET : 'bridge' },
      } satisfies ContainerSpec)
      const socket = await docker.attach(Id)
      socket.on('data', demux(onChunk))
      socket.on('error', () => undefined)
      await docker.start(Id)
      return {
        ended: docker.wait(Id, signal).then(async ({ StatusCode }) => ({
          code: StatusCode,
          outOfMemory: (await docker.container(Id))?.State.OOMKilled ?? false,
        })),
        remove: () => docker.remove(Id),
      }
    },

    async once(id: string, java: number, command: string[], onLine: (line: string) => void, job: JobControl) {
      const image = imageFor(java)
      await ensureImage(image, job)
      await mkdir(join(config.folders.run, id), { recursive: true })
      const { Id } = await docker.create(`${containerOf(id)}-einrichten-${Date.now()}`, {
        ...base(id, 3072),
        Image: image,
        Cmd: [command[0]!, '-Duser.home=/server', ...command.slice(1)],
        Env: ['HOME=/server'],
        Labels: { [`${LABEL}.setup`]: id },
      })
      const last: string[] = []
      try {
        const socket = await docker.attach(Id)
        let rest = ''
        socket.on(
          'data',
          demux((chunk) => {
            rest += chunk.toString('utf8')
            const lines = rest.split('\n')
            rest = lines.pop()!
            for (const line of lines.map((entry) => entry.trim()).filter(Boolean)) {
              last.push(line)
              if (last.length > 12) last.shift()
              onLine(line)
            }
          }),
        )
        socket.on('error', () => undefined)
        await docker.start(Id)
        const { StatusCode } = await docker.wait(Id, job.signal)
        if (StatusCode !== 0)
          throw new Refusal(502, m`Die Installation ist gescheitert (Code ${StatusCode}). Zuletzt: ${last.slice(-3).join(' ')}`)
      } finally {
        await docker.remove(Id)
      }
    },
  }
}
