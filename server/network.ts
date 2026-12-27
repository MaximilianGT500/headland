import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { atLeast, SOFTWARE_INFO } from '../shared/software.ts'
import { m } from '../shared/speech.ts'
import type { FarMember, Network } from '../shared/types.ts'
import { Refusal } from './errors.ts'
import type { Live } from './live.ts'
import { writeProperties } from './properties.ts'
import { containerOf, INNER_PORT } from './runtime.ts'
import { isUp, type Servers, type Unit } from './servers.ts'
import { inOwn } from './speech.ts'

const firstConfig = () => `config-version = "2.8"
bind = "0.0.0.0:${INNER_PORT}"
motd = "<white>${inOwn(m`Ein Netzwerk mit Headland`)}"
show-max-players = 500
online-mode = true
force-key-authentication = true
player-info-forwarding-mode = "modern"
forwarding-secret-file = "forwarding.secret"
announce-forge = false
kick-existing-players = false
ping-passthrough = "DISABLED"

[servers]
try = []

[forced-hosts]

[advanced]
compression-threshold = 256
compression-level = -1
login-ratelimit = 3000
connection-timeout = 5000
read-timeout = 30000

[query]
enabled = false
`

export type Networks = ReturnType<typeof createNetworks>

export const aliasOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[äöüß]/g, (letter) => ({ ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' })[letter]!)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

export function setTomlSection(text: string, section: string, body: string[]): string {
  const block = `[${section}]\n${body.join('\n')}\n`
  const lines = text.split('\n')
  const start = lines.findIndex((line) => line.trim() === `[${section}]`)
  if (start < 0) return `${text.replace(/\n*$/, '\n\n')}${block}`
  const length = lines.slice(start + 1).findIndex((line) => /^\s*\[/.test(line))
  const end = length < 0 ? lines.length : start + 1 + length
  return [...lines.slice(0, start), ...block.split('\n'), ...lines.slice(end)].join('\n')
}

export function setTomlValue(text: string, key: string, value: string): string {
  const pattern = new RegExp(`^(\\s*${key}\\s*=).*$`, 'm')
  return pattern.test(text) ? text.replace(pattern, (_all, head: string) => `${head} ${value}`) : `${key} = ${value}\n${text}`
}

export function setYaml(text: string, path: string[], value: string): string {
  const lines = text === '' ? [] : text.split('\n')
  let from = 0
  let until = lines.length
  for (const [depth, key] of path.entries()) {
    const indent = '  '.repeat(depth)
    const last = depth === path.length - 1
    let found = -1
    for (let index = from; index < until; index++)
      if (new RegExp(`^${indent}${key}:(?:\\s|$)`).test(lines[index]!)) {
        found = index
        break
      }
    if (found < 0) {
      const added = path
        .slice(depth)
        .map((name, step) => `${'  '.repeat(depth + step)}${name}:${depth + step === path.length - 1 ? ` ${value}` : ''}`)
      lines.splice(from, 0, ...added)
      return lines.join('\n')
    }
    if (last) {
      lines[found] = `${indent}${key}: ${value}`
      return lines.join('\n')
    }
    if (/:\s*\{\s*\}\s*$/.test(lines[found]!)) lines[found] = `${indent}${key}:`
    let end = found + 1
    while (end < until && (lines[end]!.trim() === '' || lines[end]!.startsWith(`${indent}  `) || /^\s*#/.test(lines[end]!))) end++
    from = found + 1
    until = end
  }
  return lines.join('\n')
}

export function createNetworks({ servers, live }: { servers: Servers; live: Live }) {
  const proxyOf = (id: string) => {
    const unit = servers.need(id)
    if (!SOFTWARE_INFO[unit.stored.software].proxy) throw new Refusal(400, m`Das ist kein Proxy`)
    return unit
  }
  const configOf = (id: string) => join(servers.folderOf(id), 'velocity.toml')
  const readConfig = (id: string) => readFile(configOf(id), 'utf8').catch(() => firstConfig())
  const nearAt = ({ stored }: Unit) => `${containerOf(stored.id)}:${INNER_PORT}`
  const farAt = ({ address, port }: FarMember) => `${address.includes(':') ? `[${address}]` : address}:${port}`
  const behind = (id: string) => [...servers.units.values()].filter(({ stored }) => stored.proxy === id && !stored.open)

  const secretOf = async (id: string) => {
    const file = join(servers.folderOf(id), 'forwarding.secret')
    const known = (await readFile(file, 'utf8').catch(() => '')).trim()
    if (known) return known
    const secret = randomBytes(18).toString('base64url')
    await writeFile(file, secret)
    return secret
  }

  const change = async (file: string, work: (text: string) => string) => {
    await mkdir(dirname(file), { recursive: true })
    const before = await readFile(file, 'utf8').catch(() => '')
    await writeFile(file, work(before))
  }

  const hintFor = ({ stored }: Unit): string | null => {
    const { content } = SOFTWARE_INFO[stored.software]
    if (stored.software === 'vanilla') return m`Vanilla versteht keine Weiterleitung. Wechsle zu Paper.`
    if (content === 'mod')
      return stored.software === 'fabric' || stored.software === 'quilt'
        ? m`Installier den Mod FabricProxy-Lite und trag dort das Kennwort ein.`
        : m`Installier den Mod ProxyCompatibleForge und trag dort das Kennwort ein.`
    return null
  }

  const connect = async (unit: Unit, secret: string) => {
    const { stored } = unit
    const root = servers.folderOf(stored.id)
    await writeProperties(root, { 'online-mode': 'false', 'network-compression-threshold': '-1' })
    if (SOFTWARE_INFO[stored.software].content !== 'plugin') return
    const quoted = `'${secret}'`
    if (atLeast(stored.version, '1.19'))
      await change(join(root, 'config', 'paper-global.yml'), (text) =>
        [
          ['enabled', 'true'],
          ['online-mode', 'true'],
          ['secret', quoted],
        ].reduce((yaml, [key, value]) => setYaml(yaml, ['proxies', 'velocity', key!], value!), text),
      )
    else
      await change(join(root, 'paper.yml'), (text) =>
        [
          ['enabled', 'true'],
          ['online-mode', 'true'],
          ['secret', quoted],
        ].reduce((yaml, [key, value]) => setYaml(yaml, ['settings', 'velocity-support', key!], value!), text),
      )
  }

  const disconnect = async (unit: Unit) => {
    const root = servers.folderOf(unit.stored.id)
    await writeProperties(root, { 'online-mode': 'true', 'network-compression-threshold': '256' })
    const file = join(root, 'config', 'paper-global.yml')
    if (existsSync(file)) await change(file, (text) => setYaml(text, ['proxies', 'velocity', 'enabled'], 'false'))
  }

  const firstOf = (text: string) => /^\s*try\s*=\s*\[\s*"([^"]+)"/m.exec(text)?.[1] ?? null
  const namesIn = (text: string) =>
    new Map([...text.matchAll(/^\s*"?([\w-]+)"?\s*=\s*"([^"]+:\d+)"\s*$/gm)].map(([, name, address]) => [address!, name!] as const))

  return {
    async prepare(id: string) {
      proxyOf(id)
      if (!existsSync(configOf(id))) await writeFile(configOf(id), firstConfig())
      await secretOf(id)
    },

    async read(id: string): Promise<Network> {
      proxyOf(id)
      const config = await readConfig(id)
      const first = firstOf(config)
      const names = namesIn(config)
      return {
        servers: [
          ...behind(id).map((unit) => ({ id: unit.stored.id, name: unit.stored.name, hint: hintFor(unit), node: null, at: nearAt(unit) })),
          ...(proxyOf(id).stored.far ?? []).map((far) => ({ ...far, at: farAt(far) })),
        ].map(({ id: member, name, hint, node, at }) => {
          const alias = names.get(at) ?? (aliasOf(name) || member)
          return { id: member, name, alias, first: alias === first, hint, node }
        }),
        free: [...servers.units.values()]
          .filter(({ stored }) => !stored.proxy && !SOFTWARE_INFO[stored.software].proxy)
          .map(({ stored }) => ({ id: stored.id, name: stored.name, node: null })),
      }
    },

    secret: (id: string) => {
      proxyOf(id)
      return secretOf(id)
    },

    async behind(id: string, order: { proxy: string; secret: string } | null): Promise<Pick<FarMember, 'name' | 'port' | 'hint'>> {
      const unit = servers.need(id)
      const { stored } = unit
      if (SOFTWARE_INFO[stored.software].proxy) throw new Refusal(400, m`Ein Proxy passt nicht hinter einen Proxy`)
      if (order && stored.proxy && stored.proxy !== order.proxy)
        throw new Refusal(409, m`${stored.name} hängt schon an einem anderen Proxy`)
      if ((order?.proxy ?? null) !== stored.proxy) {
        if (isUp(unit.state)) throw new Refusal(409, m`Stopp erst ${stored.name}. Der Port und die Anmeldung ändern sich.`)
        stored.proxy = order?.proxy ?? null
        stored.open = order !== null
        servers.save(unit)
        await (order ? connect(unit, order.secret) : disconnect(unit))
        servers.tell(unit)
      }
      return { name: stored.name, port: stored.settings.port, hint: hintFor(unit) }
    },

    async write(id: string, members: string[], first: string | null, far: FarMember[] = []) {
      const proxy = proxyOf(id)
      const secret = await secretOf(id)
      const wanted = members.map((member) => servers.need(member))
      for (const unit of wanted) {
        if (SOFTWARE_INFO[unit.stored.software].proxy) throw new Refusal(400, m`Ein Proxy passt nicht hinter einen Proxy`)
        if (unit.stored.proxy && unit.stored.proxy !== id) throw new Refusal(409, m`${unit.stored.name} hängt schon an einem anderen Proxy`)
      }
      const moving = [...wanted.filter(({ stored }) => stored.proxy !== id), ...behind(id).filter((unit) => !wanted.includes(unit))]
      const busy = moving.find((unit) => isUp(unit.state))
      if (busy) throw new Refusal(409, m`Stopp erst ${busy.stored.name}. Der Port und die Anmeldung ändern sich.`)
      let config = await readConfig(id)
      const known = namesIn(config)
      const names = new Map<string, string>()
      const places = [
        ...wanted.map((unit) => ({ id: unit.stored.id, name: unit.stored.name, at: nearAt(unit) })),
        ...far.map((entry) => ({ id: entry.id, name: entry.name, at: farAt(entry) })),
      ]
      for (const { id: member, name, at } of places) {
        const alias = known.get(at) ?? (aliasOf(name) || member)
        names.set(member, [...names.values()].includes(alias) ? member : alias)
      }
      for (const unit of behind(id))
        if (!wanted.includes(unit)) {
          unit.stored.proxy = null
          servers.save(unit)
          await disconnect(unit)
          servers.tell(unit)
        }
      for (const unit of wanted) {
        unit.stored.proxy = id
        servers.save(unit)
        await connect(unit, secret)
        servers.tell(unit)
      }
      const start = names.get(first ?? '') ?? [...names.values()][0]
      config = setTomlValue(config, 'player-info-forwarding-mode', '"modern"')
      config = setTomlValue(config, 'forwarding-secret-file', '"forwarding.secret"')
      config = setTomlSection(config, 'servers', [
        ...places.map(({ id: member, at }) => `${names.get(member)} = "${at}"`),
        `try = [${start ? `"${start}"` : ''}]`,
      ])
      config = setTomlSection(config, 'forced-hosts', [])
      await writeFile(configOf(id), config)
      proxy.stored.far = far
      servers.save(proxy)
      if (proxy.state === 'running') servers.send(id, 'velocity reload')
      live.changed(`servers/${id}/network`, 'servers')
    },
  }
}
