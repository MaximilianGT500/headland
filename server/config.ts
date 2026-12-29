import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { m, packText } from '../shared/speech.ts'
import manifest from '../package.json' with { type: 'json' }

const port = z.coerce.number().int().min(1).max(65535)

const environment = z.object({
  HOST: z.string().default('127.0.0.1'),
  PORT: port.default(8080),
  SFTP_PORT: port.default(2022),
  DATA_DIR: z.string().default('data'),
  DATA_HOST_DIR: z.string().default(''),
  DOCKER_HOST: z.string().default('unix:///var/run/docker.sock'),
  RUN_AS: z
    .string()
    .regex(/^\d+:\d+$/, packText(m`Das sieht so aus: ${'1000:1000'}`))
    .default('1000:1000'),
  PORT_RANGE: z
    .string()
    .regex(/^\d+-\d+$/, packText(m`Das sieht so aus: ${'25565-25664'}`))
    .default('25565-25664'),
  JAVA_IMAGE: z.string().default('eclipse-temurin:{java}-jre'),
  DATABASE_IMAGE: z.string().default('mariadb:12.3'),
  NODE_KEY: z
    .string()
    .refine((key) => key === '' || key.length >= 32, m`Der Schlüssel ist zu kurz. Nimm den, den Headland unter Nodes anzeigt.`)
    .default(''),
  PANEL_ONLY: z.enum(['0', '1']).default('0'),
  TRUST_PROXY: z.enum(['0', '1']).default('0'),
  DEMO: z.enum(['0', '1']).default('0'),
  TZ: z.string().default(Intl.DateTimeFormat().resolvedOptions().timeZone),
})

export type Config = ReturnType<typeof readConfig>

export function readConfig(env: Record<string, string | undefined>) {
  const values = environment.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== '')))
  const [uid, gid] = values.RUN_AS.split(':').map(Number) as [number, number]
  const [firstPort, lastPort] = values.PORT_RANGE.split('-').map(Number) as [number, number]
  const data = resolve(values.DATA_DIR)
  return {
    host: values.HOST,
    port: values.PORT,
    sftpPort: values.SFTP_PORT,
    data,
    hostData: values.DATA_HOST_DIR,
    docker: values.DOCKER_HOST,
    uid,
    gid,
    firstPort,
    lastPort,
    javaImage: values.JAVA_IMAGE,
    databaseImage: values.DATABASE_IMAGE,
    trustProxy: values.TRUST_PROXY === '1',
    demo: values.DEMO === '1',
    nodeKey: values.NODE_KEY,
    alone: values.PANEL_ONLY === '1' && !values.NODE_KEY,
    zone: values.TZ,
    version: manifest.version,
    home: manifest.homepage,
    agent: `MaximilianGT500/headland/${manifest.version} (${manifest.homepage})`,
    folders: {
      servers: join(data, 'servers'),
      run: join(data, 'run'),
      backups: join(data, 'backups'),
      cache: join(data, 'cache'),
      temp: join(data, 'temp'),
      database: join(data, 'database'),
      brand: join(data, 'brand'),
    },
  }
}

export const PRIVATE = 0o700

export function makeFolders(config: Config) {
  mkdirSync(config.data, { recursive: true, mode: PRIVATE })
  for (const folder of Object.values(config.folders)) mkdirSync(folder, { recursive: true })
}
