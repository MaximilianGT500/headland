import { randomBytes } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { chown, mkdir, open, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip, createGzip } from 'node:zlib'
import { inner, m, type Text } from '../shared/speech.ts'
import { DATABASE_HOST, DATABASE_PORT, type DatabasesState, type ServerDatabase } from '../shared/types.ts'
import type { Config } from './config.ts'
import type { Database } from './db.ts'
import { CommandError, type Docker } from './docker.ts'
import { missing, Refusal, textOf } from './errors.ts'
import { readTextIn, removeIn, streamIn, writeIn } from './fence.ts'
import type { JobControl, Jobs } from './jobs.ts'
import type { Live } from './live.ts'
import { NETWORK, type Runtime } from './runtime.ts'

const CONTAINER = 'headland-datenbank'
const LABEL = 'gg.headland.database'
const PAPERS = '.headland'
const LIST = 'datenbanken.json'
const PATIENCE = 180_000
const LONGEST_LIST = 1024 * 1024
const LONGEST_LINE = 64 * 1024 * 1024
const FALLBACK_USER = 999
const ROOT = '--defaults-extra-file=/headland/client.cnf'

interface Row {
  name: string
  password: string
  created_at: number
}

type Known = Pick<ServerDatabase, 'name' | 'password'>

const MEASURE = `SELECT table_schema, GREATEST(COALESCE(MAX(bytes), 0), COALESCE(SUM(data_length + index_length), 0)), COUNT(*)
  FROM information_schema.tables LEFT JOIN (
    SELECT SUBSTRING_INDEX(name, '/', 1) AS schema_name, SUM(file_size) AS bytes FROM information_schema.innodb_sys_tablespaces GROUP BY 1
  ) AS spaces ON schema_name = table_schema GROUP BY table_schema;`

export type Databases = ReturnType<typeof createDatabases>

const newPassword = () => randomBytes(18).toString('base64url').replace(/[-_]/g, 'x')
const fullName = (server: string, name: string) => `${server}_${name}`
const isKnown = ({ name, password }: Known) => /^[a-z0-9_]{1,20}$/.test(name) && /^[A-Za-z0-9]{16,64}$/.test(password)

const makeSql = (full: string, password: string) =>
  [
    `CREATE DATABASE IF NOT EXISTS \`${full}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`,
    `CREATE OR REPLACE USER '${full}'@'%' IDENTIFIED BY '${password}';`,
    `GRANT ALL PRIVILEGES ON \`${full.replaceAll('_', '\\_')}\`.* TO '${full}'@'%';`,
  ].join('\n')
const dropSql = (full: string) => `DROP DATABASE IF EXISTS \`${full}\`;\nDROP USER IF EXISTS '${full}'@'%';`

const DEFINER = /\s?DEFINER\s*=\s*(?:`[^`]*`|'[^']*'|\w+)@(?:`[^`]*`|'[^']*'|[\w%.]+)/i
const clean = (part: Buffer) =>
  Buffer.from(
    part
      .toString('latin1')
      .replace(/^(?:\/\*!\d+\s+)?(?:CREATE|DEFINER)\b.*$/gim, (line) => line.replace(DEFINER, ''))
      .replace(/^(?:CREATE DATABASE|USE)\s[^;\n]*;/gim, ''),
    'latin1',
  )

export async function* forOneDatabase(source: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
  let rest: Buffer[] = []
  let length = 0
  for await (const chunk of source) {
    const end = chunk.lastIndexOf(10) + 1
    if (end > 0) {
      yield clean(Buffer.concat([...rest, chunk.subarray(0, end)]))
      rest = []
      length = 0
    }
    if (end === chunk.length) continue
    rest.push(chunk.subarray(end))
    length += chunk.length - end
    if (length > LONGEST_LINE) throw new Refusal(400, m`Das ist keine SQL-Datei. Es gehen .sql und .sql.gz.`)
  }
  if (length > 0) yield clean(Buffer.concat(rest))
}

export function createDatabases({
  config,
  db,
  docker,
  runtime,
  jobs,
  live,
}: {
  config: Config
  db: Database
  docker: Docker
  runtime: Runtime
  jobs: Jobs
  live: Live
}) {
  const folders = { data: join(config.folders.database, 'data'), key: join(config.folders.database, 'key') }
  let rising: Promise<void> | null = null
  let sizes: { at: number; known: Map<string, { size: number; tables: number }> } | null = null

  const rows = (server: string) => db.all<Row>('SELECT name, password, created_at FROM databases WHERE server_id = ? ORDER BY name', server)
  const find = (server: string, name: string) => {
    const row = rows(server).find((entry) => entry.name === name)
    if (!row) throw missing(m`Diese Datenbank`)
    return row
  }
  const changed = (server: string) => {
    sizes = null
    live.changed(`servers/${server}/databases`)
  }

  const run = async (command: string[], options: Parameters<Docker['run']>[2] = {}) => {
    const parts: Buffer[] = []
    for await (const part of docker.run(CONTAINER, command, options)) parts.push(part)
    return Buffer.concat(parts).toString('utf8')
  }
  const sql = async (text: string) =>
    (await run(['mariadb', ROOT, '--batch', '--skip-column-names'], { input: [Buffer.from(text)] }))
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split('\t'))

  const prepareFolders = async (user: number, group: number) => {
    for (const folder of Object.values(folders)) await mkdir(folder, { recursive: true, mode: 0o700 })
    const secret = join(folders.key, 'root')
    if (!existsSync(secret)) await writeFile(secret, newPassword(), { mode: 0o600 })
    const password = await readFile(secret, 'utf8')
    await writeFile(join(folders.key, 'client.cnf'), `[client]\nuser=root\npassword=${password}\n`, { mode: 0o600 })
    if (process.getuid?.() !== 0) return
    for (const path of [...Object.values(folders), secret, join(folders.key, 'client.cnf')]) await chown(path, user, group)
  }

  const build = async () => {
    const [user, group] = config.uid === 0 ? [FALLBACK_USER, FALLBACK_USER] : [config.uid, config.gid]
    await prepareFolders(user, group)
    await docker.create(CONTAINER, {
      Image: config.databaseImage,
      Cmd: [
        'mariadbd',
        '--character-set-server=utf8mb4',
        '--collation-server=utf8mb4_unicode_ci',
        '--innodb-buffer-pool-size=256M',
        '--innodb-flush-log-at-trx-commit=2',
        '--max-connections=400',
        '--performance-schema=OFF',
      ],
      User: `${user}:${group}`,
      Env: [`TZ=${config.zone}`, 'MARIADB_ROOT_PASSWORD_FILE=/headland/root', 'MARIADB_ROOT_HOST=localhost', 'MARIADB_AUTO_UPGRADE=1'],
      Labels: { [LABEL]: runtime.hostPath(folders.data) },
      StopTimeout: 60,
      HostConfig: {
        Binds: [`${runtime.hostPath(folders.data)}:/var/lib/mysql`, `${runtime.hostPath(folders.key)}:/headland:ro`],
        Memory: 1024 * 1024 * 1024,
        PidsLimit: 1024,
        Init: true,
        ReadonlyRootfs: true,
        Tmpfs: { '/tmp': 'rw,nosuid,nodev,mode=1777', '/run/mysqld': 'rw,nosuid,nodev,mode=1777' },
        CapDrop: ['ALL'],
        SecurityOpt: ['no-new-privileges:true'],
        LogConfig: { Type: 'local', Config: { 'max-size': '4m', 'max-file': '2' } },
        RestartPolicy: { Name: 'unless-stopped' },
        NetworkMode: NETWORK,
      },
      NetworkingConfig: { EndpointsConfig: { [NETWORK]: { Aliases: [DATABASE_HOST] } } },
    })
  }

  const rise = async (job: JobControl | null) => {
    let found = await docker.container(CONTAINER)
    if (found && found.Config.Labels[LABEL] !== runtime.hostPath(folders.data))
      throw new Refusal(409, m`Auf diesem Rechner gehört der Container ${CONTAINER} zu einer anderen Installation`)
    if (found && found.Config.Image !== config.databaseImage) {
      await docker.stop(CONTAINER, 60)
      await docker.remove(CONTAINER)
      found = null
    }
    if (!found) {
      await runtime.ensureImage(config.databaseImage, job, m`MariaDB wird geladen`)
      await build()
    }
    if (!found?.State.Running) await docker.start(CONTAINER)
    job?.step(m`MariaDB startet`)
    for (const end = Date.now() + PATIENCE; ;) {
      job?.signal.throwIfAborted()
      const ready = await run(['healthcheck.sh', '--connect', '--innodb_initialized']).then(
        () => true,
        () => false,
      )
      if (ready) return
      const now = await docker.container(CONTAINER)
      if (!now?.State.Running || Date.now() > end) {
        const last = (await docker.logs(CONTAINER, 3).catch(() => '')).trim().split('\n').slice(-2).join(' ')
        throw new Refusal(502, last ? m`MariaDB startet nicht: ${last}` : m`MariaDB startet nicht`)
      }
      await new Promise((done) => setTimeout(done, 400))
    }
  }
  const ensure = (job: JobControl | null = null) =>
    (rising ??= rise(job).finally(() => {
      rising = null
    }))

  const measure = async () => {
    if (sizes && sizes.at > Date.now() - 10_000) return sizes.known
    const list = await sql(MEASURE)
    sizes = { at: Date.now(), known: new Map(list.map(([full, size, tables]) => [full!, { size: Number(size), tables: Number(tables) }])) }
    return sizes.known
  }

  const rest = async () => {
    if (db.get('SELECT name FROM databases LIMIT 1')) return
    await docker.stop(CONTAINER, 60).catch(() => undefined)
    await docker.remove(CONTAINER).catch(() => undefined)
  }

  const store = (server: string, name: string, password: string) =>
    db.run('INSERT INTO databases (server_id, name, password, created_at) VALUES (?, ?, ?, ?)', server, name, password, Date.now())

  const dump = (full: string, signal?: AbortSignal) =>
    docker.run(CONTAINER, ['mariadb-dump', ROOT, '--single-transaction', '--quick', '--routines', '--triggers', '--events', full], {
      ...(signal ? { signal } : {}),
    })
  const fill = async (server: string, { name, password }: Known, content: AsyncIterable<Buffer>, signal: AbortSignal) => {
    const full = fullName(server, name)
    await run(
      [
        'mariadb',
        '--no-defaults',
        '--sandbox',
        '--local-infile=0',
        '--default-character-set=utf8mb4',
        `--user=${full}`,
        `--database=${full}`,
      ],
      {
        env: [`MYSQL_PWD=${password}`],
        input: forOneDatabase(content),
        signal,
      },
    ).catch((error: unknown) => {
      throw error instanceof CommandError ? new Refusal(400, m`MariaDB nimmt das nicht an: ${inner(error.text)}`) : error
    })
  }

  const clear = (root: string) => removeIn(root, PAPERS)

  return {
    async state(server: string): Promise<DatabasesState> {
      const known = rows(server)
      let problem: Text | null = null
      let found = new Map<string, { size: number; tables: number }>()
      if (known.length > 0)
        try {
          await ensure()
          found = await measure()
        } catch (error) {
          problem = textOf(error)
        }
      return {
        host: DATABASE_HOST,
        port: DATABASE_PORT,
        problem,
        databases: known.map(({ name, password, created_at: createdAt }) => {
          const full = fullName(server, name)
          return { name, full, password, createdAt, ...(found.get(full) ?? { size: problem ? null : 0, tables: problem ? null : 0 }) }
        }),
      }
    },

    add(server: string, name: string) {
      if (rows(server).some((entry) => entry.name === name))
        throw new Refusal(409, m`Den Namen gibt es schon`, { name: m`Den Namen gibt es schon` })
      return jobs.start(server, m`Datenbank anlegen`, async (job) => {
        await ensure(job)
        const password = newPassword()
        await sql(makeSql(fullName(server, name), password))
        store(server, name, password)
        changed(server)
      })
    },
    async renew(server: string, name: string) {
      find(server, name)
      await ensure()
      const password = newPassword()
      await sql(`ALTER USER '${fullName(server, name)}'@'%' IDENTIFIED BY '${password}';`)
      db.run('UPDATE databases SET password = ? WHERE server_id = ? AND name = ?', password, server, name)
      changed(server)
    },
    async remove(server: string, name: string) {
      find(server, name)
      await ensure()
      await sql(dropSql(fullName(server, name)))
      db.run('DELETE FROM databases WHERE server_id = ? AND name = ?', server, name)
      changed(server)
      await rest()
    },
    async download(server: string, name: string) {
      find(server, name)
      await ensure()
      const packed = createGzip({ level: 3 })
      pipeline(Readable.from(dump(fullName(server, name)), { objectMode: false }), packed).catch((error: Error) => packed.destroy(error))
      return { name: `${name}.sql.gz`, body: packed }
    },
    load(server: string, name: string, file: string) {
      const row = find(server, name)
      return jobs.start(server, m`Datenbank einspielen`, async (job) => {
        try {
          await ensure(job)
          job.step(m`Tabellen werden eingespielt`)
          const handle = await open(file)
          const { buffer: head } = await handle.read(Buffer.alloc(4), 0, 4, 0)
          await handle.close()
          const source = createReadStream(file, { highWaterMark: 256 * 1024 })
          const zipped = head.readUInt16BE(0) === 0x1f8b
          if (!zipped && head.includes(0)) throw new Refusal(400, m`Das ist keine SQL-Datei. Es gehen .sql und .sql.gz.`)
          const content = zipped ? source.on('error', () => undefined).pipe(createGunzip()) : source
          await fill(server, row, content as AsyncIterable<Buffer>, job.signal)
          changed(server)
        } finally {
          await rm(file, { force: true })
        }
      })
    },

    async drop(server: string) {
      const known = rows(server)
      if (known.length === 0) return
      await ensure()
        .then(() => sql(known.map(({ name }) => dropSql(fullName(server, name))).join('\n')))
        .catch((error: unknown) => console.error('MariaDB:', textOf(error)))
      db.run('DELETE FROM databases WHERE server_id = ?', server)
      await rest()
    },

    async pack(server: string, root: string, job: JobControl | null = null) {
      const known = rows(server)
      if (known.length === 0) return
      job?.step(m`Datenbanken werden gesichert`)
      await ensure()
      await clear(root)
      for (const { name } of known) await writeIn(root, `${PAPERS}/${name}.sql`, dump(fullName(server, name), job?.signal), { mode: 0o600 })
      const list = known.map(({ name, password }): Known => ({ name, password }))
      await writeIn(root, `${PAPERS}/${LIST}`, JSON.stringify(list), { mode: 0o600 })
    },
    async unpack(server: string, root: string, job: JobControl | null = null) {
      const text = await readTextIn(root, `${PAPERS}/${LIST}`, LONGEST_LIST).catch(() => null)
      if (text === null) return
      const signal = job?.signal ?? new AbortController().signal
      try {
        const list = (JSON.parse(text) as Known[]).filter(isKnown)
        if (list.length === 0) return
        await ensure(job)
        job?.step(m`Datenbanken werden eingespielt`)
        for (const known of list) {
          const full = fullName(server, known.name)
          const { body } = await streamIn(root, `${PAPERS}/${known.name}.sql`)
          try {
            await sql(`DROP DATABASE IF EXISTS \`${full}\`;\n${makeSql(full, known.password)}`)
            db.run('DELETE FROM databases WHERE server_id = ? AND name = ?', server, known.name)
            store(server, known.name, known.password)
            await fill(server, known, body, signal)
          } finally {
            body.destroy()
          }
        }
        changed(server)
      } catch (error) {
        if (signal.aborted) throw error
        throw new Refusal(502, m`Die Datenbanken ließen sich nicht einspielen: ${inner(textOf(error))}`)
      } finally {
        await clear(root)
      }
    },
    clear,
    papers: PAPERS,

    open() {
      if (db.get('SELECT name FROM databases LIMIT 1')) ensure().catch((error: unknown) => console.error('MariaDB:', textOf(error)))
    },
  }
}
