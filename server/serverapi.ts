import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { Hono, type MiddlewareHandler } from 'hono'
import { MANAGED } from '../shared/properties.ts'
import { SOFTWARE_INFO } from '../shared/software.ts'
import { type Area, may } from '../shared/rights.ts'
import { inner, isLanguage, m } from '../shared/speech.ts'
import { bedrockPortOf, type BackupsState, type Report, type ServerSettings, type TaskInput } from '../shared/types.ts'
import { missing, Refusal } from './errors.ts'
import * as input from './input.ts'
import type { Ctx, Env, Kit } from './kit.ts'
import type { Panel } from './panel.ts'
import { readProperties, writeProperties } from './properties.ts'
import { isUp } from './servers.ts'

export const ACTS = {
  kick: m`Rausgeworfen`,
  ban: m`Gesperrt`,
  unban: m`Entsperrt`,
  op: m`Zum Operator gemacht`,
  deop: m`Operatorrechte entzogen`,
  allow: m`Auf die Whitelist gesetzt`,
  disallow: m`Von der Whitelist genommen`,
  banIp: m`IP-Adresse gesperrt`,
  unbanIp: m`IP-Adresse entsperrt`,
} as const

const REMOTE = /^(?:enable-rcon$|rcon\.|management-server-)/
const SECRET = /password|secret/

const commandsIn = ({ buttons, macros, replies, rewards, flags }: ServerSettings) => [
  ...buttons.map(({ command }) => `buttons ${command}`),
  ...macros.map(({ commands }) => `macros ${commands}`),
  ...replies.filter(({ command }) => command !== '').map(({ command }) => `replies ${command}`),
  ...rewards.map(({ command }) => `rewards ${command}`),
  ...(/-XX:On\w*Error=/.test(flags) ? [`flags ${flags}`] : []),
]
const orders = ({ steps }: Pick<TaskInput, 'steps'>) => steps.some(({ kind }) => kind === 'command')
const sameWork = (one: TaskInput, other: TaskInput) =>
  JSON.stringify([one.trigger, one.steps]) === JSON.stringify([other.trigger, other.steps])

export function serverRoutes(panel: Panel, kit: Kit) {
  const { auth, servers, jobs, live } = panel
  const { beforeOf, body, download, drawing, idOf, need, needAdmin, needPerson, needRight, note, noted, picture, started, titleOf } = kit
  const one = new Hono<Env>()
  const needDrop: MiddlewareHandler<Env> = async (c, next) => {
    const access = auth.accessOf(c.get('who'), idOf(c))!
    if (!access.owner && !(access.level === 'manage' && auth.mayPanel(c.get('who'), 'create')))
      throw new Refusal(403, m`Dafür fehlt dir das Recht`)
    await next()
  }
  const has = (c: Ctx, ...areas: Area[]) => may(auth.accessOf(c.get('who'), idOf(c))!, ...areas)
  const needConsole = (c: Ctx, wanted: boolean) => {
    if (wanted && !has(c, 'console')) throw new Refusal(403, m`Befehle ändert nur, wer auch die Konsole bedienen darf`)
  }
  one.put('/lock', need(), needRight('nodes'), async (c) => {
    const { on } = await body(c, input.switchInput)
    await servers.lock(idOf(c), on)
    noted(c, on ? m`Server gesperrt` : m`Server entsperrt`)
    live.changed('servers', `servers/${idOf(c)}`)
    return c.json({ ok: true })
  })
  one.get('/', need(), (c) =>
    c.json({
      ...servers.detail(servers.need(idOf(c)), auth.accessOf(c.get('who'), idOf(c))!),
      address: panel.db.readSetting<string>('address') ?? '',
    }),
  )
  one.get('/plan', need(), async (c) => {
    if (auth.accessOf(c.get('who'), idOf(c))!.level !== 'manage') throw new Refusal(403, m`Dafür fehlt dir das Recht`)
    return c.json(await panel.templates.planOf(idOf(c)))
  })
  one.put('/', need('settings'), async (c) => {
    const wish = await body(c, input.settingsInput)
    const unit = servers.need(idOf(c))
    const { stored } = unit
    if (servers.portTaken(wish.port, 'tcp', stored.id))
      throw new Refusal(409, m`Den Port benutzt schon ein anderer Server`, { port: m`Schon vergeben` })
    for (const [index, entry] of wish.extraPorts.entries())
      if (servers.portTaken(entry.port, entry.protocol, stored.id) || (entry.protocol === 'tcp' && entry.port === wish.port))
        throw new Refusal(409, m`Port ${String(entry.port)} ist schon vergeben`, { [`extraPorts.${index}.port`]: m`Schon vergeben` })
    if (stored.open && wish.port !== stored.settings.port)
      throw new Refusal(409, m`Der Proxy kennt diesen Port`, { port: m`Nimm den Server erst aus dem Netzwerk` })
    const before = stored.settings
    const known = new Set(commandsIn(before))
    needConsole(
      c,
      commandsIn(wish).some((command) => !known.has(command)),
    )
    stored.settings = { ...wish, gate: before.gate }
    stored.name = wish.name
    servers.save(unit)
    servers.tell(unit)
    if (unit.container && (before.cpus !== wish.cpus || before.cores !== wish.cores))
      await panel.docker.limit(unit.container, {
        NanoCpus: Math.round(wish.cpus * 1e9),
        CpusetCpus: wish.cores || `0-${(await panel.docker.info()).NCPU - 1}`,
      })
    const restart = isUp(unit.state) && (['port', 'memory', 'java', 'profile', 'flags'] as const).some((key) => before[key] !== wish[key])
    noted(c, m`Einstellungen geändert`)
    live.changed('servers', `servers/${stored.id}`)
    return c.json({ restart: restart || (isUp(unit.state) && JSON.stringify(before.extraPorts) !== JSON.stringify(wish.extraPorts)) })
  })
  one.delete('/', need(), needDrop, async (c) => {
    const { name } = servers.need(idOf(c)).stored
    const busy = jobs.of(idOf(c))
    if (busy) throw new Refusal(409, m`Gerade läuft „${inner(busy.title)}“. Warte, bis das fertig ist.`)
    note(c, m`Server gelöscht`, m`${name}`)
    panel.tasks.forget(idOf(c))
    await panel.offers.forget(idOf(c))
    await servers.remove(idOf(c))
    return c.json({ ok: true })
  })
  one.post('/clone', need('files'), needRight('create'), async (c) => {
    const { name, worlds } = await body(c, input.cloneInput)
    const source = servers.need(idOf(c))
    if (isUp(source.state)) throw new Refusal(409, m`Stopp den Server, bevor du ihn kopierst`)
    const own = (await panel.worlds.list(idOf(c)).catch(() => [])).map((world) => world.name)
    const unit = await servers.clone(
      idOf(c),
      name,
      worlds,
      (path) => own.some((world) => path === world || path.startsWith(`${world}/`)) || path.startsWith('logs'),
    )
    panel.tasks.copy(idOf(c), unit.stored.id)
    noted(c, m`Server kopiert`, m`${name}`)
    live.changed('servers')
    return c.json({ id: unit.stored.id }, 201)
  })
  one.post('/software', need('content'), async (c) => {
    const { backup, ...wish } = await body(c, input.softwareInput)
    const result = panel.creator.change(idOf(c), wish, backup)
    noted(c, m`Version gewechselt`, m`${inner(SOFTWARE_INFO[wish.software].title)} ${wish.version}`)
    return started(c, result)
  })
  const POWER = { start: m`Gestartet`, stop: m`Gestoppt`, restart: m`Neu gestartet`, kill: m`Hart beendet` } as const
  one.post('/power', need('power'), async (c) => {
    const { action } = await body(c, input.powerInput)
    noted(c, POWER[action])
    await servers.power(idOf(c), action)
    return c.json({ ok: true })
  })
  one.post('/maintenance', need('settings'), async (c) => {
    const { on, text } = await body(c, input.maintenanceInput)
    if (on) await servers.maintain(idOf(c), text)
    else await servers.stop(idOf(c))
    noted(c, on ? m`Wartung begonnen` : m`Wartung beendet`)
    return c.json({ ok: true })
  })
  one.get('/logs', need('console'), async (c) => c.json(await panel.logs.search(idOf(c), c.req.query('q') ?? '')))
  one.get('/report', need('console'), async (c) => {
    const { memory, reserved, cpus } = await panel.stats.host('')
    return c.json({ ...(await panel.logs.report(idOf(c))), machine: { memory, reserved, cpus } } satisfies Report)
  })
  one.post('/logs/share', need('console'), async (c) => {
    const shared = await panel.logs.share(idOf(c))
    noted(c, m`Log geteilt`, m`${shared.url}`)
    return c.json(shared)
  })
  one.post('/command', need('console'), async (c) => {
    const { text, echo } = await body(c, input.commandInput)
    const command = text.replace(/^\//, '')
    noted(c, m`Befehl ausgeführt`, m`${text}`)
    if (echo) return c.json({ lines: await servers.echo(idOf(c), command) })
    servers.send(idOf(c), command)
    return c.json({ ok: true })
  })
  one.post('/bridge', need('players'), async (c) => {
    const { name, text } = await body(c, input.bridgeInput)
    panel.stage.bridge(idOf(c), name, text)
    return c.json({ ok: true })
  })
  one.get('/commands', need('console'), async (c) => c.json(await panel.commands.tree(idOf(c))))
  one.get('/icon', need(), (c) => {
    const icon = servers.icon(idOf(c))
    return icon
      ? c.body(icon as never, 200, { 'content-type': 'image/png', 'cache-control': 'private, max-age=60' })
      : c.body(null, 204, { 'cache-control': 'private, max-age=60' })
  })
  one.get('/history', need(), async (c) =>
    c.json(await panel.stats.history(idOf(c), Math.min(60 * 24 * 30, Math.max(10, Number(c.req.query('minutes')) || 60)))),
  )
  one.get('/events', need(), (c) => {
    const events = panel.history.list(idOf(c), {
      kind: c.req.query('kind') ?? '',
      player: c.req.query('player') ?? '',
      before: beforeOf(c),
    })
    return c.json(
      has(c, 'console', 'players') ? events : events.map((event) => (event.kind === 'command' ? { ...event, text: '' } : event)),
    )
  })
  one.get('/properties', need('settings'), async (c) => {
    const properties = await readProperties(servers.folderOf(idOf(c)))
    return c.json(has(c, 'console') ? properties : Object.fromEntries(Object.entries(properties).filter(([key]) => !SECRET.test(key))))
  })
  one.put('/properties', need('settings'), async (c) => {
    const wish = await body(c, input.propertiesInput)
    for (const key of MANAGED) delete wish[key]
    const remote = Object.keys(wish).filter((key) => REMOTE.test(key))
    if (remote.length > 0 && !has(c, 'console')) {
      const before = await readProperties(servers.folderOf(idOf(c)))
      if (remote.some((key) => wish[key] !== before[key])) throw new Refusal(403, m`Dafür fehlt dir das Recht`)
    }
    await writeProperties(servers.folderOf(idOf(c)), wish)
    if (wish['max-players']) servers.need(idOf(c)).slots = Number(wish['max-players']) || 20
    noted(c, m`Spieleinstellungen geändert`, m`${Object.keys(wish).join(', ')}`)
    return c.json({ restart: isUp(servers.need(idOf(c)).state) })
  })
  one.get('/pictures/:stamp/:space/:name{.+\\.png}', need(), (c) => drawing(c, idOf(c), c.req.param('space')))
  one.get('/words', need(), async (c) => {
    const language = c.req.query('language') ?? ''
    const words = await panel.dictionary.words(idOf(c), isLanguage(language) ? language : 'en')
    if (words) c.header('cache-control', 'private, max-age=3600')
    return c.json(words)
  })
  one.get('/rules', need('settings'), async (c) => c.json(await panel.commands.rules(idOf(c))))
  one.put('/rules', need('settings'), async (c) => {
    const { name, value } = await body(c, input.ruleInput)
    await panel.commands.setRule(idOf(c), name, value)
    noted(c, m`Spielregel geändert`, m`${name} = ${value}`)
    return c.json({ ok: true })
  })

  one.get('/brakes', need('settings'), async (c) => c.json(await panel.brakes.last(idOf(c))))
  one.post('/brakes', need('settings'), async (c) => {
    const { seconds } = await body(c, input.brakesInput)
    return started(c, panel.brakes.start(idOf(c), seconds))
  })
  one.get('/advice', need('settings'), async (c) => c.json(await panel.advisor.list(idOf(c))))
  one.post('/advice/:advice', need('settings'), async (c) => {
    if (c.req.param('advice').startsWith('mod:') && !has(c, 'content')) throw new Refusal(403, m`Dafür fehlt dir das Recht`)
    const result = await panel.advisor.apply(idOf(c), c.req.param('advice'))
    noted(c, m`Vorschlag übernommen`, m`${c.req.param('advice')}`)
    live.changed(`servers/${idOf(c)}`)
    return result ? started(c, result) : c.json({ job: null })
  })
  one.get('/generate', need('worlds'), async (c) => c.json(await panel.generator.info(idOf(c))))
  one.post('/generate', need('worlds'), async (c) => {
    const { radius, realm } = await body(c, input.generateInput)
    const { installed, needs } = await panel.generator.info(idOf(c))
    const access = auth.accessOf(c.get('who'), idOf(c))!
    if ((needs !== 'nothing' && !may(access, 'power')) || (!installed && !may(access, 'content')))
      throw new Refusal(403, m`Dafür muss der Server neu starten oder ein Plugin bekommen, und das darfst du nicht`)
    panel.generator.start(idOf(c), radius, realm)
    noted(c, m`Welt wird vorab erzeugt`, m`${radius} Blöcke`)
    return c.json({ ok: true }, 202)
  })
  one.put('/generate', need('worlds'), async (c) => {
    const { action } = await body(c, input.generateAction)
    await panel.generator.act(idOf(c), action)
    return c.json({ ok: true })
  })

  one.get('/players', need(), async (c) => {
    const state = await panel.players.state(idOf(c))
    return c.json(has(c, 'players', 'console') ? state : { ...state, bannedIps: [] })
  })
  one.get('/players/:uuid', need('players'), async (c) => {
    const backup = c.req.query('backup') || null
    if (backup && !has(c, 'backups')) throw missing(m`Dieses Backup`)
    return c.json(await panel.players.profile(idOf(c), c.req.param('uuid'), backup))
  })
  one.get('/players/:uuid/versions', need('backups'), async (c) => c.json(await panel.players.versions(idOf(c), c.req.param('uuid'))))
  one.post('/players/:uuid/versions', need('backups'), async (c) => {
    const { backup } = await body(c, input.pastInput)
    await panel.players.bringBack(idOf(c), c.req.param('uuid'), backup)
    noted(c, m`Spielerstand zurückgeholt`, m`${c.req.param('uuid')}`)
    return c.json({ ok: true })
  })
  one.post('/players/:uuid/refresh', need('players'), async (c) => {
    await panel.players.refresh(idOf(c))
    return c.json({ ok: true })
  })
  one.post('/players/:uuid/take', need('players'), async (c) => {
    const { name, item } = await panel.players.take(idOf(c), c.req.param('uuid'), await body(c, input.takeInput))
    noted(c, m`Gegenstand weggenommen`, m`${name}: ${item.count}-mal ${item.id}`)
    return c.json({ ok: true })
  })
  one.post('/players', need('players'), async (c) => {
    const { action, name, reason, until } = await body(c, input.playerInput)
    if ((action === 'op' || action === 'deop') && !may(auth.accessOf(c.get('who'), idOf(c))!, 'console'))
      throw new Refusal(403, m`Operatorrechte vergibt nur, wer den Server verwaltet`)
    const who = c.get('who')
    if (action === 'allow')
      await panel.gate.admit(idOf(c), name, { how: who.id === 'discord' ? 'discord' : 'panel', by: who.name, free: true })
    else if (action === 'disallow') await panel.gate.dismiss(idOf(c), name, who.name)
    else await panel.records.act(idOf(c), action, name, reason, who.name, until)
    noted(c, ACTS[action], reason ? m`${name}: ${reason}` : m`${name}`)
    return c.json({ ok: true })
  })
  one.get('/stock', need('players'), async (c) => c.json(await panel.stock.state(idOf(c))))
  one.post('/stock', need('players'), (c) => started(c, panel.stock.count(idOf(c))))
  one.get('/stock/places', need('players'), async (c) => c.json(await panel.stock.find(idOf(c), c.req.query('item') ?? '')))
  one.get('/gate', need('players'), async (c) => c.json(await panel.gate.state(idOf(c))))
  one.get('/gate/door', need(), (c) =>
    c.json({ text: panel.gate.rules(idOf(c)).text, bedrock: bedrockPortOf(servers.need(idOf(c)).stored.settings) }),
  )
  one.put('/gate/rules', need('players'), async (c) => {
    await panel.gate.setRules(idOf(c), await body(c, input.gateInput))
    noted(c, m`Regeln der Whitelist geändert`)
    return c.json({ ok: true })
  })
  one.post('/gate/admit', need('players'), async (c) => {
    const { name, by, how, until, again, gift } = await body(c, input.admitInput)
    if (gift?.commands && !may(auth.accessOf(c.get('who'), idOf(c))!, 'console')) throw new Refusal(403, m`Dafür fehlt dir das Recht`)
    const answer = await panel.gate.admit(idOf(c), name, { how, by, until, again, gift })
    if (answer.entrance !== 'known')
      noted(c, how === 'key' ? m`Schlüssel eingelöst` : ACTS.allow, how === 'key' ? m`${answer.name}: ${by}` : m`${answer.name}`)
    return c.json(answer)
  })
  one.post('/gate/guests', need('players'), async (c) => {
    const { names, ...wish } = await body(c, input.guestsInput)
    const { name: by } = c.get('who')
    const result = await panel.gate.admitAll(idOf(c), [...new Set(names)], { ...wish, by, free: true })
    if (result.done.length > 0) noted(c, ACTS.allow, m`${result.done.join(', ').slice(0, 400)}`)
    if (result.done.length === 0 && result.failed[0]) throw new Refusal(409, result.failed[0].why, { names: result.failed[0].why })
    return c.json(result)
  })
  one.put('/gate/guests/:uuid', need('players'), async (c) => {
    const patch = await body(c, input.guestChange)
    const name = panel.gate.change(idOf(c), c.req.param('uuid'), patch)
    noted(c, m`Eintrag der Whitelist geändert`, m`${name}`)
    return c.json({ ok: true })
  })
  one.post('/gate/expel', need('players'), async (c) => {
    const { uuids } = await body(c, input.uuidsInput)
    const gone = await panel.gate.expel(idOf(c), uuids, c.get('who').name)
    if (gone.length > 0) noted(c, ACTS.disallow, m`${gone.join(', ').slice(0, 400)}`)
    return c.json({ gone })
  })
  one.put('/gate/knocks', need('players'), async (c) => {
    const { name, quiet } = await body(c, input.knockInput)
    panel.gate.hush(idOf(c), name, quiet)
    return c.json({ ok: true })
  })
  one.post('/gate/queue/:entry', need('players'), async (c) => {
    const { yes } = await body(c, input.decideInput)
    const name = await panel.gate.seat(idOf(c), c.req.param('entry'), yes, c.get('who').name)
    if (yes) noted(c, ACTS.allow, m`${name}`)
    return c.json({ ok: true })
  })
  one.post('/gate/open', need('players'), async (c) => {
    const { hours, stay } = await body(c, input.openInput)
    await panel.gate.open(idOf(c), hours, stay, c.get('who').name)
    noted(c, m`Offene Tür`, m`${{ n: hours, one: m`Stunde`, many: m`Stunden` }}`)
    return c.json({ ok: true })
  })
  one.get('/players/:uuid/remarks', need('players'), (c) => c.json(panel.records.list(idOf(c), c.req.param('uuid'))))
  one.post('/players/:uuid/remarks', need('players'), async (c) => {
    const wish = await body(c, input.remarkInput)
    const name = panel.records.note(idOf(c), c.req.param('uuid'), wish, c.get('who').name)
    if (wish.kind === 'warn') noted(c, m`Verwarnt`, m`${name}: ${wish.text}`)
    return c.json({ ok: true })
  })
  one.delete('/players/:uuid/remarks/:remark', need('players'), (c) => {
    panel.records.drop(idOf(c), c.req.param('uuid'), c.req.param('remark'))
    noted(c, m`Eintrag aus der Akte gelöscht`)
    return c.json({ ok: true })
  })
  one.get('/ranks', need(), async (c) => c.json(await panel.players.ranks(idOf(c))))
  one.get('/feats', need(), async (c) => c.json(await panel.feats.list(idOf(c))))
  one.get('/contests', need(), (c) => c.json(panel.contests.state(idOf(c))))
  one.post('/contests', need('players'), async (c) => {
    const wish = await body(c, input.contestInput)
    const id = await panel.contests.begin(idOf(c), wish)
    noted(c, m`Wettbewerb gestartet`, m`${wish.title}`)
    return c.json({ id }, 201)
  })
  one.post('/contests/stop', need('players'), async (c) => {
    const { on } = await body(c, input.switchInput)
    const title = await panel.contests.stop(idOf(c), on)
    noted(c, on ? m`Wettbewerb gewertet` : m`Wettbewerb abgebrochen`, m`${title}`)
    return c.json({ ok: true })
  })
  one.delete('/contests/:contest', need('players'), (c) => {
    panel.contests.drop(idOf(c), c.req.param('contest'))
    return c.json({ ok: true })
  })
  one.post('/master/give', need('console'), async (c) => {
    const { to, gifts } = await body(c, input.giveInput)
    await panel.master.give(idOf(c), to, gifts)
    noted(c, m`Gegenstände gegeben`, m`${to === '@a' ? '*' : to}: ${gifts.map(({ item, count }) => `${count} ${item}`).join(', ')}`)
    return c.json({ ok: true })
  })
  one.post('/master/effect', need('console'), async (c) => {
    const wish = await body(c, input.effectInput)
    await panel.master.effect(idOf(c), wish)
    noted(
      c,
      wish.effect ? m`Effekt gegeben` : m`Effekte entfernt`,
      m`${[wish.to === '@a' ? '*' : wish.to, wish.effect].filter(Boolean).join(': ')}`,
    )
    return c.json({ ok: true })
  })
  one.get('/master/scores', need(), async (c) => c.json(await panel.master.tops(idOf(c))))
  one.post('/master/sky', need('players'), async (c) => {
    const wish = await body(c, input.skyInput)
    if ('difficulty' in wish && !may(auth.accessOf(c.get('who'), idOf(c))!, 'settings'))
      throw new Refusal(403, m`Dafür fehlt dir das Recht`)
    await panel.master.sky(idOf(c), wish)
    return c.json({ ok: true })
  })
  one.post('/master/kits/:kit', need('players'), async (c) => {
    const { to } = await body(c, input.kitInput)
    const { name } = await panel.master.handOut(idOf(c), c.req.param('kit'), to)
    noted(c, m`Kit gegeben`, m`${name}: ${to === '@a' ? '*' : to}`)
    return c.json({ ok: true })
  })
  one.post('/players/button', need('players'), async (c) => {
    const { label, player } = await body(c, input.buttonInput)
    const button = servers.need(idOf(c)).stored.settings.buttons.find((entry) => entry.label === label)
    if (!button) throw missing(m`Diesen Knopf`)
    servers.send(idOf(c), button.command.replaceAll('{player}', () => player).replace(/^\//, ''))
    noted(c, m`Knopf „${label}“`, m`${player}`)
    return c.json({ ok: true })
  })
  one.put('/whitelist', need('players'), async (c) => {
    const { on } = await body(c, input.switchInput)
    await panel.gate.turn(idOf(c), on, c.get('who').name)
    noted(c, on ? m`Whitelist eingeschaltet` : m`Whitelist ausgeschaltet`)
    return c.json({ ok: true })
  })

  one.get('/content', need('content'), async (c) => c.json(await panel.content.list(idOf(c))))
  one.get('/content/configs', need('files'), async (c) => c.json(await panel.content.configs(idOf(c), c.req.query('path') ?? '')))
  one.post('/content/check', need('content'), async (c) => c.json({ count: await panel.content.checkUpdates(idOf(c)) }))
  one.post('/content/ready', need('content'), async (c) => {
    const { version } = await body(c, input.readyInput)
    return c.json(await panel.content.ready(idOf(c), version))
  })
  one.post('/content/preview', need('content'), async (c) => {
    const { source, project, release } = await body(c, input.installInput)
    return c.json(await panel.content.preview(idOf(c), source, project, release))
  })
  one.post('/content', need('content'), async (c) => {
    const { source, project, release } = await body(c, input.installInput)
    noted(c, m`Mod oder Plugin installiert`, m`${await titleOf(source, project)}`)
    return started(c, panel.content.install(idOf(c), source, project, release))
  })
  one.post('/content/update', need('content'), async (c) => {
    const { paths, careful } = await body(c, input.updateInput)
    noted(c, m`Updates installiert`, paths.length > 0 ? m`${paths.join(', ')}` : inner(m`Alle`))
    return started(c, panel.content.update(idOf(c), paths, careful))
  })
  one.get('/content/verdict', need('content'), async (c) => c.json(await panel.detective.last(idOf(c))))
  one.delete('/content/verdict', need('content'), async (c) => {
    await panel.detective.forget(idOf(c))
    return c.json({ ok: true })
  })
  one.post('/content/search', need('content'), (c) => {
    noted(c, m`Ursache gesucht`)
    return started(c, panel.detective.search(idOf(c)))
  })
  one.post('/content/toggle', need('content'), async (c) => {
    const { paths, on } = await body(c, input.toggleInput)
    await panel.content.toggle(idOf(c), paths, on)
    noted(c, on ? m`Eingeschaltet` : m`Ausgeschaltet`, m`${paths.join(', ')}`)
    return c.json({ ok: true })
  })
  one.post('/content/remove', need('content'), async (c) => {
    const { paths } = await body(c, input.pathsInput)
    await panel.content.remove(idOf(c), paths)
    noted(c, m`Mod oder Plugin gelöscht`, m`${paths.join(', ')}`)
    return c.json({ ok: true })
  })
  one.post('/bedrock', need('content'), (c) => {
    noted(c, m`Geyser installiert`)
    return started(c, panel.content.bedrock(idOf(c)))
  })
  one.get('/voice', need('content'), async (c) => c.json(await panel.voice.show(idOf(c))))
  one.post('/voice', need('content'), (c) => {
    noted(c, m`Sprachchat eingerichtet`)
    return started(c, panel.voice.install(idOf(c)))
  })
  one.post('/voice/port', need('content'), async (c) => {
    await panel.voice.open(idOf(c))
    noted(c, m`Port für den Sprachchat geöffnet`)
    return c.json({ ok: true })
  })

  one.get('/pack/update', need('content'), async (c) => c.json(await panel.packs.updates(idOf(c))))
  one.post('/pack/update', need('content'), async (c) => {
    const { release } = await body(c, input.releaseInput)
    noted(c, m`Modpack aktualisiert`)
    return started(c, panel.packs.change(idOf(c), release))
  })
  one.get('/pack/export', need('content'), async (c) => {
    const made = await panel.packs.export(idOf(c), input.exportInput.parse({ ...c.req.query(), folders: c.req.queries('folder') ?? [] }))
    noted(c, m`Modpack exportiert`, m`${made.name}`)
    return download(c, made.name, made.body)
  })

  one.get('/worlds', need('worlds'), async (c) => c.json(await panel.worlds.list(idOf(c))))
  one.post('/worlds', need('worlds'), async (c) => {
    const wish = await body(c, input.worldInput)
    await panel.worlds.create(idOf(c), wish)
    noted(c, m`Welt angelegt`, m`${wish.name}`)
    return c.json({ ok: true }, 201)
  })
  one.post('/worlds/import', need('worlds'), async (c) => {
    const { name, upload } = await body(c, input.worldImport)
    noted(c, m`Welt importiert`, m`${name}`)
    return started(c, panel.worlds.import(idOf(c), upload, name))
  })
  one.post('/worlds/:world/use', need('worlds'), async (c) => {
    await panel.worlds.use(idOf(c), c.req.param('world'))
    noted(c, m`Welt gewechselt`, m`${c.req.param('world')}`)
    return c.json({ ok: true })
  })
  one.put('/worlds/:world', need('worlds'), async (c) => {
    const { name } = await body(c, input.renameInput)
    await panel.worlds.rename(idOf(c), c.req.param('world'), name)
    noted(c, m`Welt umbenannt`, m`${c.req.param('world')} heißt jetzt ${name}`)
    return c.json({ ok: true })
  })
  one.delete('/worlds/:world', need('worlds'), async (c) => {
    noted(c, m`Welt gelöscht`, m`${c.req.param('world')}`)
    return started(c, await panel.worlds.remove(idOf(c), c.req.param('world')))
  })
  one.get('/worlds/:world/export', need('worlds'), async (c) => {
    const made = await panel.worlds.export(idOf(c), c.req.param('world'))
    noted(c, m`Welt heruntergeladen`, m`${c.req.param('world')}`)
    return download(c, made.name, made.body)
  })
  one.post('/worlds/:world/trim', need('worlds'), async (c) => {
    const { minutes, really } = await body(c, input.trimInput)
    if (really) noted(c, m`Welt verkleinert`, m`${c.req.param('world')}, unter ${minutes} Minuten`)
    return started(c, await panel.worlds.trim(idOf(c), c.req.param('world'), minutes, really))
  })
  one.post('/worlds/:world/section', need('worlds'), async (c) => {
    const wish = await body(c, input.sectionInput)
    const result = await panel.worlds.section(idOf(c), c.req.param('world'), wish)
    noted(
      c,
      wish.backup ? m`Ausschnitt zurückgeholt` : m`Ausschnitt neu erzeugt`,
      m`${c.req.param('world')}, Chunks ${wish.from.join(' ')} bis ${wish.to.join(' ')}`,
    )
    return started(c, result)
  })
  one.delete('/worlds/:world/dimensions/:dimension', need('worlds'), async (c) => {
    noted(c, m`Dimension zurückgesetzt`, m`${c.req.param('dimension')}`)
    return started(c, await panel.worlds.clear(idOf(c), c.req.param('world'), c.req.param('dimension')))
  })
  one.put('/worlds/:world/datapacks', need('worlds'), async (c) => {
    const { file, on } = await body(c, input.datapackInput)
    await panel.worlds.setDatapack(idOf(c), c.req.param('world'), file, on)
    noted(c, on ? m`Datenpaket eingeschaltet` : m`Datenpaket ausgeschaltet`, m`${file}`)
    return c.json({ ok: true })
  })
  one.delete('/worlds/:world/datapacks/:file', need('worlds'), async (c) => {
    await panel.worlds.removeDatapack(idOf(c), c.req.param('world'), c.req.param('file'))
    noted(c, m`Datenpaket gelöscht`, m`${c.req.param('file')}`)
    return c.json({ ok: true })
  })
  one.post('/datapacks', need('worlds'), async (c) => {
    const { source, project, release } = await body(c, input.installInput)
    noted(c, m`Datenpaket installiert`, m`${await titleOf(source, project)}`)
    return started(c, panel.content.datapack(idOf(c), source, project, release))
  })
  one.post('/announce', need('players'), async (c) => {
    const { announce, player } = await body(c, input.callInput)
    panel.stage.announce(idOf(c), announce, player)
    noted(c, m`Ansage gemacht`, m`${announce.text}`)
    return c.json({ ok: true })
  })
  one.post('/chat', need('players'), async (c) => {
    const { text } = await body(c, input.speakInput)
    panel.stage.speak(idOf(c), c.get('who').name, text)
    return c.json({ ok: true })
  })
  one.post('/macro', need('players'), async (c) => {
    const { label } = await body(c, input.macroInput)
    panel.greeter.macro(idOf(c), label)
    noted(c, m`Schnellbefehl „${label}“`)
    return c.json({ ok: true })
  })
  one.get('/polls', need(), (c) => c.json(panel.greeter.polls(idOf(c))))
  one.post('/polls', need('players'), async (c) => {
    const { question, options, minutes } = await body(c, input.pollInput)
    noted(c, m`Umfrage gestartet`, m`${question}`)
    return c.json(panel.greeter.ask(idOf(c), question, options, minutes), 201)
  })
  one.post('/polls/stop', need('players'), (c) => {
    panel.greeter.stopPoll(idOf(c))
    return c.json({ ok: true })
  })
  one.delete('/polls/:at', need('players'), (c) => {
    panel.greeter.dropPoll(idOf(c), Number(c.req.param('at')) || 0)
    return c.json({ ok: true })
  })
  one.get('/meeting', need(), (c) => {
    const state = panel.meetings.state(idOf(c))
    return c.json(may(auth.accessOf(c.get('who'), idOf(c))!, 'players') ? state : { ...state, requests: [] })
  })
  one.post('/meeting/dates', need('players'), async (c) => {
    const date = panel.meetings.addDate(idOf(c), await body(c, input.dateInput))
    noted(c, m`Termin angelegt`, m`${date.title}`)
    return c.json(date, 201)
  })
  one.put('/meeting/dates/:date', need('players'), async (c) => {
    panel.meetings.changeDate(idOf(c), c.req.param('date'), await body(c, input.dateInput))
    return c.json({ ok: true })
  })
  one.delete('/meeting/dates/:date', need('players'), (c) => {
    noted(c, m`Termin gelöscht`, m`${panel.meetings.dropDate(idOf(c), c.req.param('date'))}`)
    return c.json({ ok: true })
  })
  one.post('/meeting/requests/:request', need('players'), async (c) => {
    const { yes } = await body(c, input.decideInput)
    const name = await panel.meetings.answer(idOf(c), c.req.param('request'), yes, c.get('who').name)
    noted(c, yes ? m`Anfrage angenommen` : m`Anfrage abgelehnt`, m`${name}`)
    return c.json({ ok: true })
  })
  one.delete('/meeting/requests/:request', need('players'), (c) => {
    panel.meetings.dropRequest(idOf(c), c.req.param('request'))
    return c.json({ ok: true })
  })
  one.get('/public', need(), async (c) => c.json(await panel.meetings.show(idOf(c))))
  one.get('/public/dates', need(), (c) =>
    c.text(panel.meetings.calendar(idOf(c), c.req.query('address') ?? ''), 200, { 'content-type': 'text/calendar; charset=utf-8' }),
  )
  one.get('/public/map', need(), async (c) => c.json(await panel.meetings.map(idOf(c))))
  one.get('/public/pack', need(), async (c) => {
    const { path, name, size } = await panel.offers.file(idOf(c))
    return download(c, name, createReadStream(path), size)
  })
  one.get('/public/map/:world/:dimension/:place', need(), async (c) => {
    const [, x, z] = /^(-?\d{1,6})\.(-?\d{1,6})$/.exec(c.req.param('place')) ?? []
    if (!x || !z || !(await panel.meetings.mapOpen(idOf(c), c.req.param('world')))) throw missing(m`Diese Kachel`)
    const kind = c.req.query('klein') ? 'small' : c.req.query('hoch') ? 'heights' : 'whole'
    return picture(
      c,
      await panel.worlds.tile(idOf(c), c.req.param('world'), c.req.param('dimension'), Number(x), Number(z), kind),
      31536000,
    )
  })
  one.post('/public/requests', need(), async (c) => {
    const { name, text } = await body(c, input.requestInput)
    panel.meetings.request(idOf(c), { name, text })
    return c.json({ ok: true }, 201)
  })
  one.get('/storage', need('files'), async (c) =>
    c.json(await panel.storages.state(idOf(c), Math.max(0, Number(c.req.query('days')) || 0))),
  )
  one.post('/storage/clean', need('files'), async (c) => {
    const { kinds, days } = await body(c, input.cleanInput)
    noted(c, m`Speicherplatz aufgeräumt`)
    return c.json(await panel.storages.clean(idOf(c), kinds, days))
  })
  one.get('/rhythm', need(), async (c) => c.json(await panel.reviews.rhythm(idOf(c))))
  one.get('/review', need(), async (c) => c.json(await panel.reviews.review(idOf(c), Number(c.req.query('year')) || null)))
  one.get('/places', need(), async (c) => c.json(await panel.places.state(idOf(c), c.req.query('world') || null)))
  one.post('/places', need('worlds'), async (c) => {
    const place = await panel.places.add(idOf(c), await body(c, input.spotInput), c.get('who').name)
    noted(c, m`Ort gemerkt`, m`${place.title}`)
    return c.json(place, 201)
  })
  one.post('/places/bring', need('players'), async (c) => {
    const { player, ...to } = await body(c, input.bringInput)
    await panel.places.bring(idOf(c), player, to)
    noted(c, m`Teleportiert`, m`${player}: ${to.x} ${to.z}`)
    return c.json({ ok: true })
  })
  one.put('/places/:place', need('worlds'), async (c) => {
    await panel.places.change(idOf(c), c.req.param('place'), await body(c, input.spotInput))
    return c.json({ ok: true })
  })
  one.delete('/places/:place', need('worlds'), (c) => {
    noted(c, m`Ort gelöscht`, m`${panel.places.remove(idOf(c), c.req.param('place'))}`)
    return c.json({ ok: true })
  })
  one.get('/map', need(), async (c) =>
    c.json(await panel.worlds.map(idOf(c), c.req.query('world') || null, may(auth.accessOf(c.get('who'), idOf(c))!, 'worlds'))),
  )
  one.get('/map/past', need('backups'), async (c) =>
    c.json(await panel.worlds.past(idOf(c), c.req.query('world') || null, c.req.query('dimension') || 'minecraft:overworld')),
  )
  one.post('/map/find', need('worlds'), async (c) => c.json(await panel.places.find(idOf(c), await body(c, input.findInput))))
  one.post('/map/border', need('worlds'), async (c) => {
    const wish = await body(c, input.borderInput)
    await panel.places.fence(idOf(c), wish)
    noted(c, m`Weltgrenze geändert`, m`${wish.size} Blöcke`)
    return c.json({ ok: true })
  })
  one.post('/map/save', need('worlds'), async (c) => {
    await panel.worlds.saveNow(idOf(c))
    return c.json({ ok: true })
  })
  one.get('/map/:world/:dimension/:place', need(), async (c) => {
    const [, x, z] = /^(-?\d{1,6})\.(-?\d{1,6})$/.exec(c.req.param('place')) ?? []
    if (!x || !z) throw missing(m`Diese Kachel`)
    const kind = c.req.query('klein') ? 'small' : c.req.query('hoch') ? 'heights' : c.req.query('schicht') ? 'layers' : 'whole'
    const spot = [idOf(c), c.req.param('world'), c.req.param('dimension'), Number(x), Number(z), kind] as const
    const past = c.req.query('stand')
    if (past && !may(auth.accessOf(c.get('who'), idOf(c))!, 'backups')) throw missing(m`Dieses Backup`)
    return picture(c, past ? await panel.worlds.pastTile(...spot, past) : await panel.worlds.tile(...spot), 31536000)
  })

  one.post('/uploads', need('content', 'worlds', 'files'), async (c) =>
    c.json({ id: await panel.files.keepUpload(c.req.query('name') ?? '', c.req.raw.body) }, 201),
  )
  one.get('/resourcepack', need('content'), async (c) => c.json(await panel.resources.read(idOf(c))))
  one.put('/resourcepack/upload', need('content'), async (c) => {
    const made = await panel.resources.put(idOf(c), c.req.raw.body, c.req.query('base') ?? '')
    noted(c, m`Ressourcenpaket hochgeladen`)
    return c.json(made)
  })
  one.delete('/resourcepack', need('content'), async (c) => {
    await panel.resources.remove(idOf(c))
    noted(c, m`Ressourcenpaket entfernt`)
    return c.json({ ok: true })
  })
  one.get('/databases', need('databases'), async (c) => c.json(await panel.databases.state(idOf(c))))
  one.post('/databases', need('databases'), async (c) => {
    const { name } = await body(c, input.databaseInput)
    const job = panel.databases.add(idOf(c), name)
    noted(c, m`Datenbank angelegt`, m`${name}`)
    return started(c, job)
  })
  one.post('/databases/:name/password', need('databases'), async (c) => {
    await panel.databases.renew(idOf(c), c.req.param('name'))
    noted(c, m`Neues Passwort für eine Datenbank`, m`${c.req.param('name')}`)
    return c.json({ ok: true })
  })
  one.get('/databases/:name/download', need('databases'), async (c) => {
    const { name, body: content } = await panel.databases.download(idOf(c), c.req.param('name'))
    noted(c, m`Datenbank heruntergeladen`, m`${c.req.param('name')}`)
    return download(c, name, content)
  })
  one.put('/databases/:name/upload', need('databases'), async (c) => {
    const name = c.req.param('name')
    const file = panel.files.upload(await panel.files.keepUpload(c.req.query('file') ?? '', c.req.raw.body))
    const job = panel.databases.load(idOf(c), name, file)
    noted(c, m`Datenbank eingespielt`, m`${name}`)
    return started(c, job)
  })
  one.delete('/databases/:name', need('databases'), async (c) => {
    await panel.databases.remove(idOf(c), c.req.param('name'))
    noted(c, m`Datenbank gelöscht`, m`${c.req.param('name')}`)
    return c.json({ ok: true })
  })

  one.get('/files', need('files'), async (c) => c.json(await panel.files.list(idOf(c), c.req.query('path') ?? '')))
  one.get('/files/text', need('files'), async (c) => c.json(await panel.files.read(idOf(c), c.req.query('path') ?? '')))
  one.get('/files/history', need('files'), async (c) => c.json(await panel.backups.history(idOf(c), c.req.query('path') ?? '')))
  one.get('/files/past', need('files'), async (c) =>
    c.json(await panel.files.past(idOf(c), c.req.query('backup') ?? '', c.req.query('path') ?? '')),
  )
  one.put('/files/text', need('files'), async (c) => {
    const { path, text, changedAt } = await body(c, input.fileInput)
    const saved = await panel.files.write(idOf(c), path, text, changedAt)
    noted(c, m`Datei gespeichert`, m`${path}`)
    return c.json(saved)
  })
  one.post('/files/folder', need('files'), async (c) => {
    const { path, name } = await body(c, input.folderInput)
    await panel.files.folder(idOf(c), path, name)
    noted(c, m`Ordner angelegt`, m`${path}/${name}`)
    return c.json({ ok: true }, 201)
  })
  one.post('/files/move', need('files'), async (c) => {
    const { paths, target, name } = await body(c, input.moveInput)
    await panel.files.move(idOf(c), paths, target, name)
    noted(
      c,
      name ? m`Umbenannt` : m`Verschoben`,
      name ? m`${paths.join(', ')} nach ${target || '/'} als ${name}` : m`${paths.join(', ')} nach ${target || '/'}`,
    )
    return c.json({ ok: true })
  })
  one.post('/files/copy', need('files'), async (c) => {
    const { paths } = await body(c, input.pathsInput)
    for (const path of paths) await panel.files.copy(idOf(c), path)
    noted(c, m`Kopiert`, m`${paths.join(', ')}`)
    return c.json({ ok: true })
  })
  one.post('/files/remove', need('files'), async (c) => {
    const { paths } = await body(c, input.pathsInput)
    await panel.files.remove(idOf(c), paths)
    noted(c, m`Dateien gelöscht`, m`${paths.join(', ')}`)
    return c.json({ ok: true })
  })
  one.post('/files/unpack', need('files'), async (c) => {
    const { paths } = await body(c, input.pathsInput)
    noted(c, m`Archiv entpackt`, m`${paths[0]}`)
    return started(c, panel.files.unpack(idOf(c), paths[0]!))
  })
  one.put('/files/upload', need('files'), async (c) => {
    const path = c.req.query('path') ?? ''
    await panel.files.save(idOf(c), path, c.req.raw.body)
    noted(c, m`Hochgeladen`, m`${path}`)
    live.changed(`servers/${idOf(c)}/content`)
    return c.json({ ok: true })
  })
  one.get('/files/download', need('files'), async (c) => {
    const wanted = input.paths.parse(c.req.queries('path') ?? [])
    const made = await panel.files.download(idOf(c), wanted)
    noted(c, m`Heruntergeladen`, m`${wanted.join(', ')}`)
    return download(c, made.name, made.body, made.size)
  })

  one.get('/backups', need('backups'), (c) =>
    c.json({ ...panel.backups.list(idOf(c)), away: panel.courier.state(idOf(c)) } satisfies BackupsState),
  )
  one.post('/backups/away', need('backups'), (c) => {
    panel.courier.want(idOf(c))
    return c.json({ ok: true })
  })
  one.post('/backups', need('backups'), async (c) => {
    const { note: text } = await body(c, input.backupInput)
    noted(c, m`Backup angelegt`, m`${text}`)
    return started(c, panel.backups.start(idOf(c), 'manual', text ? m`${text}` : ''))
  })
  one.get('/backups/:backup', need('backups'), async (c) => c.json(await panel.backups.contents(idOf(c), c.req.param('backup'))))
  one.get('/backups/:backup/download', need('backups'), async (c) => {
    const made = await panel.backups.download(idOf(c), c.req.param('backup'))
    noted(c, m`Backup heruntergeladen`, m`${made.name}`)
    return download(c, made.name, Readable.from(made.parts))
  })
  one.post('/backups/:backup/restore', need('backups'), async (c) => {
    const { only } = await body(c, input.restoreInput)
    noted(c, m`Backup wiederhergestellt`, m`${only.join(', ')}`)
    return started(c, panel.backups.restore(idOf(c), c.req.param('backup'), only))
  })
  one.post('/backups/:backup/check', need('backups'), (c) => started(c, panel.backups.check(idOf(c), c.req.param('backup'))))
  one.put('/backups/:backup', need('backups'), async (c) => {
    panel.backups.keep(idOf(c), c.req.param('backup'), (await body(c, input.switchInput)).on)
    return c.json({ ok: true })
  })
  one.delete('/backups/:backup', need('backups'), (c) => {
    noted(c, m`Backup gelöscht`)
    return started(c, panel.backups.remove(idOf(c), c.req.param('backup')))
  })

  one.get('/tasks', need('tasks'), (c) => c.json(panel.tasks.list(idOf(c))))
  one.post('/tasks', need('tasks'), async (c) => {
    const wish = await body(c, input.taskInput)
    needConsole(c, orders(wish))
    const task = panel.tasks.add(idOf(c), wish)
    noted(c, m`Aufgabe angelegt`, m`${task.name}`)
    return c.json(task, 201)
  })
  one.put('/tasks/:task', need('tasks'), async (c) => {
    const wish = await body(c, input.taskInput)
    const before = panel.tasks.list(idOf(c)).find(({ id }) => id === c.req.param('task'))
    needConsole(c, before !== undefined && (orders(before) || orders(wish)) && !sameWork(before, wish))
    const task = panel.tasks.change(idOf(c), c.req.param('task'), wish)
    noted(c, m`Aufgabe geändert`, m`${task.name}`)
    return c.json(task)
  })
  one.post('/tasks/:task/run', need('tasks'), (c) => {
    panel.tasks.runNow(idOf(c), c.req.param('task'))
    noted(c, m`Aufgabe ausgeführt`)
    return c.json({ ok: true })
  })
  one.delete('/tasks/:task', need('tasks'), (c) => {
    panel.tasks.remove(idOf(c), c.req.param('task'))
    noted(c, m`Aufgabe gelöscht`)
    return c.json({ ok: true })
  })

  one.get('/network', need('settings'), async (c) => c.json(await panel.networks.read(idOf(c))))
  one.get('/network/secret', need('settings'), needPerson, async (c) => c.json({ secret: await panel.networks.secret(idOf(c)) }))
  one.put('/network', need('settings'), needAdmin, async (c) => {
    const { servers: members, first, far } = await body(c, input.networkInput)
    await panel.networks.write(idOf(c), members, first, far)
    noted(c, m`Netzwerk geändert`)
    return c.json({ ok: true })
  })
  return one
}
