import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isLanguage, m, type Language } from '../shared/speech.ts'
import { WHOLE } from '../shared/rights.ts'
import type { Host, MainNode, Server } from '../shared/types.ts'
import { createAdvisor } from './advice.ts'
import { createAiServices } from './ai/services.ts'
import { createAudit } from './audit.ts'
import { createAuth } from './auth.ts'
import { createBackups } from './backups.ts'
import { createBoard } from './board.ts'
import { createBrakes } from './brakes.ts'
import { createBrand } from './brand.ts'
import { createBundles } from './bundle.ts'
import { createCommands } from './commands.ts'
import { makeFolders, type Config } from './config.ts'
import { createContent } from './content.ts'
import { createContests } from './contests.ts'
import { createCourier } from './courier.ts'
import { createCreator } from './creator.ts'
import { createDatabases } from './databases.ts'
import { openDatabase } from './db.ts'
import { createDetective } from './detective.ts'
import { createDictionary } from './dictionary.ts'
import { createDiscord } from './discord/bot.ts'
import { createDocker } from './docker.ts'
import { createDrives } from './drive.ts'
import { reasonOf, Refusal } from './errors.ts'
import { createFeats } from './feats.ts'
import { createFiles } from './files.ts'
import { createGate } from './gate.ts'
import { createGateKeys } from './gatekeys.ts'
import { createGenerator } from './generate.ts'
import { createGreeter } from './greeter.ts'
import { createHistory } from './history.ts'
import { createHosts } from './hosts.ts'
import { createJobs } from './jobs.ts'
import { createLive } from './live.ts'
import { createLogs } from './logs.ts'
import { createMarket } from './market.ts'
import { createMaster } from './master.ts'
import { createMover } from './mover.ts'
import { createNetworks } from './network.ts'
import { createNews } from './news.ts'
import { createNodes } from './nodes.ts'
import { createNotices } from './notices.ts'
import { createNotify } from './notify.ts'
import { createOffers } from './offers.ts'
import { createMeetings } from './meeting.ts'
import { createPushes, type Told } from './push.ts'
import { createParcel } from './parcel.ts'
import { createPasskeys } from './passkeys.ts'
import { createProbes } from './probe.ts'
import { createProviders } from './providers.ts'
import { createPacks } from './packs.ts'
import { createPictures } from './pictures.ts'
import { createPlaces } from './places.ts'
import { createPlayers } from './players.ts'
import { createPool } from './pool.ts'
import { createRecords } from './records.ts'
import { createReleases } from './release.ts'
import { createResources } from './resources.ts'
import { createReports } from './report.ts'
import { createReviews } from './review.ts'
import { createRuntime } from './runtime.ts'
import { createServers } from './servers.ts'
import { createSftp } from './sftp.ts'
import { createSoftware } from './software.ts'
import { inOwn, ownLanguage, setOwnLanguage } from './speech.ts'
import { createStage } from './stage.ts'
import { createStats } from './stats.ts'
import { createStock } from './stock.ts'
import { createStorages } from './storage.ts'
import { createTasks } from './tasks.ts'
import { createTemplates } from './templates.ts'
import { createUpdates } from './updates.ts'
import { createVoice } from './voice.ts'
import { createWeb } from './web.ts'
import { createWorlds } from './worlds.ts'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const FORGET: [folder: string, after: number][] = [
  ['files', 60 * DAY],
  ['packs', 30 * DAY],
  ['icons', 60 * DAY],
  ['skins', 30 * DAY],
]

export type Panel = ReturnType<typeof createPanel>

export function createPanel(config: Config) {
  makeFolders(config)
  const db = openDatabase(join(config.data, 'headland.db'))
  const stored = db.readSetting<string>('language')
  if (isLanguage(stored)) setOwnLanguage(stored)
  const docker = createDocker(config.docker)
  const live = createLive()
  const jobs = createJobs(live)
  const pool = createPool()
  const web = createWeb(config.agent, config.folders.cache, config.folders.temp)
  const auth = createAuth(db)
  const passkeys = createPasskeys({ db, auth })
  const providers = createProviders({ db, auth, web })
  const history = createHistory(db, live)
  const runtime = createRuntime(config, docker)
  const servers = createServers({ config, db, docker, runtime, live, jobs, history })
  const hosting = (): boolean => !main().alone || servers.units.size > 0
  const stats = createStats({ config, db, docker, live, servers, hosting })
  const databases = createDatabases({ config, db, docker, runtime, jobs, live })
  servers.onRemove(databases.drop)
  const backups = createBackups({ config, databases, db, jobs, live, pool, servers })
  const files = createFiles({ servers, jobs, live, temp: config.folders.temp, backups })
  const worlds = createWorlds({ config, servers, files, jobs, live, pool, backups })
  const players = createPlayers({ config, db, live, servers, web, worlds, backups })
  const software = createSoftware(web)
  const market = createMarket({ config, db, web })
  const content = createContent({ db, servers, files, worlds, market, pool, jobs, live, backups, web })
  const probes = createProbes({ config, runtime, servers })
  const detective = createDetective({ config, content, jobs, live, probes, servers, web })
  const packs = createPacks({ config, servers, market, web, jobs, runtime, software, backups, content })
  const networks = createNetworks({ servers, live })
  const notify = createNotify({ db, live, servers, backups, stats })
  const stage = createStage({ servers, history })
  const greeter = createGreeter({ db, live, servers, stage })
  const places = createPlaces({ db, live, servers, worlds, stage })
  const master = createMaster({ db, players, servers, stage })
  const dictionary = createDictionary({ config, servers, web })
  const pictures = createPictures({ config, db, jobs, live, pool, servers, web })
  const feats = createFeats({ db, worlds })
  const records = createRecords({ db, live, players, servers, stage })
  const contests = createContests({ db, dictionary, live, master, notify, servers, stage })
  const offers = createOffers({ config, content, market, packs, servers })
  const voice = createVoice({ content, jobs, live, servers })
  const gate = createGate({ db, live, master, notify, players, servers, stage })
  const meetings = createMeetings({ contests, db, gate, live, notify, offers, places, servers, stage, voice, worlds })
  const reviews = createReviews({ db, servers, worlds })
  const reports = createReports({ db, notify, servers })
  const tasks = createTasks({ db, servers, backups, notify, live, content, stage })
  const templates = createTemplates({ db, servers, content, tasks })
  const creator = createCreator({ servers, jobs, files, packs, backups, networks, software, content, tasks })
  const logs = createLogs({ servers })
  const resources = createResources({ servers, files, pool })
  const storages = createStorages({ config, db, live, pool, servers })
  const stock = createStock({ config, jobs, live, players, pool, servers, worlds })
  const commands = createCommands({ config, servers, web })
  const nodes = createNodes({
    db,
    live,
    taken: (server) => servers.units.has(server),
    orders: () => ({
      pictures: db.readSetting<boolean>('pictures') ?? true,
      news: db.readSetting<boolean>('news') ?? true,
      language: ownLanguage(),
      curseforge: db.readSetting<string>('curseforge') ?? '',
      hooks: notify.all(),
      depot: courier.place(),
    }),
  })
  const brand = createBrand({ db, config })
  const news = createNews({ auth, db, live })
  const pushes = createPushes({
    allows: news.allows,
    watches: news.watches,
    auth,
    contact: config.home,
    db,
    icon: () => brand.manifest().icons[0]!.src,
  })
  const main = (): MainNode => ({
    name: '',
    place: '',
    open: true,
    paused: false,
    cap: 0,
    alone: false,
    ...db.readSetting<Partial<MainNode>>('main'),
    ...(config.alone ? { alone: true } : {}),
  })
  const mainName = () => main().name || inOwn(m`Hauptrechner`)
  auth.watchHeld((id) => {
    const unit = servers.units.get(id)
    if (unit) return unit.stored.locked ? 'locked' : main().paused ? 'paused' : null
    const link = nodes.holder(id)
    return link ? (link.servers.get(id)?.held ?? (link.row.paused ? 'paused' : null)) : null
  })
  const notices = createNotices(db)
  const releases = createReleases({ config, db, web })
  const updates = createUpdates({ config, content, db, jobs, notify, releases, servers })
  const hosts = createHosts({
    db,
    look: async () => [
      { node: '', host: await stats.host('') },
      ...nodes.list().map(({ id, host, up }): { node: string; host: Host | null } => ({ node: id, host: up ? host : null })),
    ],
  })
  live.opens('jobs', () => [...jobs.list(), ...nodes.jobs()])
  const fleet = async (): Promise<Server[]> => {
    await nodes.fresh()
    const address = db.readSetting<string>('address') ?? ''
    const { paused } = main()
    return [
      ...[...servers.units.values()].map((unit) => {
        const server = servers.describe(unit, WHOLE)
        return { ...server, address, held: server.held ?? (paused ? 'paused' : null) }
      }),
      ...nodes.servers().map(({ link, server }) => nodes.describe(link, server, WHOLE)),
    ]
  }
  const audit = createAudit(db, (server) => servers.units.get(server)?.stored.name ?? nodes.nameOf(server))
  const drives = createDrives(files)
  const sftp = createSftp({ config, db, auth, audit, drives, nodes, fleet })
  const board = config.nodeKey ? null : createBoard({ db, notify, fleet })
  const gateKeys = createGateKeys({ db, fleet, live })
  const discord = config.nodeKey ? null : createDiscord({ config, db, fleet, keys: gateKeys, live })
  if (discord) {
    const pass = (told: Told) => {
      news.keep(told)
      void pushes.tell(told).catch(() => undefined)
      discord.told(told)
    }
    notify.listen(pass)
    nodes.onTold(pass)
    nodes.onTurn((name, up, problem) =>
      up
        ? notify.node(m`${name} ist wieder da`, '')
        : notify.node(m`${name} ist nicht erreichbar`, problem ?? m`Seit einer Minute keine Antwort.`),
    )
    auth.watch(
      ({ user, name, ip, browser, system }) =>
        notify.login(
          m`${name} hat sich von einem neuen Gerät angemeldet`,
          m`${[browser, system].filter(Boolean).join(', ') || '?'}, ${ip || '?'}`,
          user,
        ),
      (name, ip) => notify.login(m`Viele falsche Passwörter für ${name}`, m`Von ${ip || '?'}. Headland bremst diese Adresse jetzt.`, null),
    )
  }
  const bundles = createBundles({ config, databases, db, live, servers, tasks })
  const courier = createCourier({ backups, bundles, config, db, jobs, live, pool, servers, tasks })
  courier.onProblem(notify.lateBackup)
  const move = createMover({ servers, nodes, jobs, bundles, offers, tasks })
  const advisor = createAdvisor({ db, servers, content })
  const generator = createGenerator({ servers, content })
  const brakes = createBrakes({ config, content, jobs, live, servers })
  const ai = createAiServices(db)
  const parcel = createParcel({ config })
  const ends = new Set<() => void>()
  let ready = false
  const useDocker = async () => {
    if (ready || !hosting()) return
    await runtime.prepare()
    databases.open()
    ready = true
  }

  const tidy = async () => {
    history.tidy()
    hosts.tidy()
    ai.tidy()
    records.tidy()
    gate.tidy()
    news.tidy()
    meetings.tidy()
    const sweep = async (folder: string, after: number): Promise<void> => {
      for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
        const path = join(folder, entry.name)
        if (entry.isDirectory()) {
          await sweep(path, after)
          continue
        }
        const info = await stat(path).catch(() => null)
        if (info && info.mtimeMs < Date.now() - after) await rm(path, { force: true })
      }
    }
    for (const [folder, after] of FORGET) await sweep(join(config.folders.cache, folder), after)
    await sweep(config.folders.temp, 6 * HOUR)
    for (const old of ['karten', 'karten-2', 'karten-3']) await rm(join(config.folders.cache, old), { recursive: true, force: true })
  }
  const timer = setInterval(() => void tidy().catch((error: unknown) => console.error('Aufräumen:', reasonOf(error))), 6 * HOUR)
  timer.unref()
  const pulse = setInterval(() => {
    if (!config.nodeKey) void hosts.round().catch(() => undefined)
  }, MINUTE)
  pulse.unref()

  return {
    ai,
    config,
    db,
    docker,
    live,
    jobs,
    pool,
    web,
    auth,
    history,
    runtime,
    servers,
    stats,
    storages,
    stock,
    backups,
    files,
    worlds,
    players,
    software,
    market,
    content,
    packs,
    networks,
    courier,
    creator,
    passkeys,
    providers,
    templates,
    databases,
    notify,
    probes,
    pushes,
    tasks,
    stage,
    greeter,
    places,
    master,
    feats,
    records,
    gate,
    gateKeys,
    contests,
    meetings,
    offers,
    voice,
    reviews,
    reports,
    commands,
    detective,
    dictionary,
    pictures,
    logs,
    resources,
    advisor,
    generator,
    brand,
    hosts,
    main,
    mainName,
    async changeMain(wish: MainNode) {
      if (wish.alone && servers.units.size > 0) throw new Refusal(409, m`Hier liegen noch Server. Zieh sie zuerst auf einen Node um.`)
      db.writeSetting('main', wish)
      await useDocker()
    },
    notices,
    news,
    releases,
    updates,
    audit,
    brakes,
    drives,
    sftp,
    nodes,
    fleet,
    board,
    bundles,
    discord,
    move,
    parcel,
    dismiss(user: string) {
      live.drop(user)
      sftp.drop(user)
    },
    speak(language: Language) {
      db.writeSetting('language', language)
      setOwnLanguage(language)
      nodes.pushAll()
    },
    async open() {
      if (!config.nodeKey) nodes.open()
      if (!config.nodeKey) await sftp.open()
      void releases.look().catch(() => undefined)
      servers.know()
      await useDocker()
      await servers.load()
      contests.open()
      discord?.open()
      courier.open()
      void tidy().catch(() => undefined)
    },
    onClose: (work: () => void) => void ends.add(work),
    async close() {
      for (const work of ends) work()
      clearInterval(timer)
      clearInterval(pulse)
      updates.close()
      await sftp.close()
      await drives.close()
      nodes.close()
      board?.close()
      discord?.close()
      courier.close()
      tasks.close()
      greeter.close()
      master.close()
      records.close()
      gate.close()
      meetings.close()
      contests.close()
      reports.close()
      stage.close()
      notify.close()
      stats.close()
      live.close()
      await servers.close()
      await pool.close()
      db.close()
    },
  }
}
