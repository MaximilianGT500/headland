import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { APP, BOT_TOKEN, flake, type FakeUser } from '../server/demo/discord.ts'
import { forDiscord, forGame, nameForDiscord, type DiscordInfo, type DiscordWish } from '../shared/discord.ts'
import type { GateState } from '../shared/gate.ts'
import { type Meeting, NO_PAGE } from '../shared/meeting.ts'
import type { AuditEntry, ServerDetail, ServerSettings } from '../shared/types.ts'
import { german, openBench, sleep, until, type Bench } from './werkzeug.ts'

let bench: Bench
let id = ''
let sent: string[] = []
let emily: FakeUser
let mia: FakeUser
let guild: ReturnType<Bench['services']['discord']['guild']>
let channel = ''

before(async () => {
  bench = await openBench()
  await bench.emi.call('PUT', 'settings', { address: 'mc.example.com' })
  id = await bench.make({ name: 'Survival', port: 25_565 })
  const { servers } = bench.panel
  const { send } = servers
  servers.send = (server, command) => {
    sent.push(command)
    send(server, command)
  }
  Object.assign(bench.panel.discord!.pace, { haste: 40, first: 60 })
  const { discord } = bench.services
  guild = discord.guild('Freunde', { roles: ['Helfer', 'Chef', 'Spieler'], channels: ['minecraft', 'status', 'geheim'] })
  channel = discord.channel(guild, 'minecraft')
  emily = discord.person(guild, 'Emily', ['Helfer'], 'Emily die Baumeisterin')
  mia = discord.person(guild, 'Mia')
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  servers.send(id, 'testjoin Emi')
  await until(async () => (await bench.emi.get<ServerDetail>(`servers/${id}`)).online.includes('Emi'), 'Emi')
})
after(() => bench.close())

const info = () => bench.emi.get<DiscordInfo>('discord')
const link = async (patch: Partial<DiscordWish> = {}) => {
  const { discord } = bench.services
  await bench.emi.call('PUT', `discord/links/${id}`, {
    guild: guild.id,
    channel,
    chat: true,
    events: ['join', 'leave', 'death', 'feat', 'crash', 'request', 'date'],
    board: '',
    crew: [discord.role(guild, 'Helfer')],
    chiefs: [discord.role(guild, 'Chef')],
    players: [],
    ...patch,
  } satisfies DiscordWish)
}
const change = async (patch: Partial<ServerSettings>) => {
  const { settings } = await bench.emi.get<ServerDetail>(`servers/${id}`)
  await bench.emi.call('PUT', `servers/${id}`, { ...settings, ...patch })
}
const textsIn = (place: string) => bench.services.discord.in(place).map(({ body }) => String(body.content ?? ''))
const cardIn = (place: string, title: string) =>
  until(
    () =>
      bench.services.discord
        .in(place)
        .findLast(({ body }) => (body.embeds as { title?: string }[] | undefined)?.some((embed) => embed.title === title)),
    title,
  )

test('Texte wechseln zwischen Discord und dem Spiel, ohne dass etwas kaputtgeht', () => {
  assert.equal(forDiscord('Komm zu §6Emi_die_Erste§r *schnell*'), 'Komm zu Emi\\_die\\_Erste \\*schnell\\*')
  assert.equal(forDiscord('https://example.com/a_b_c ist_da'), 'https://example.com/a_b_c ist\\_da')
  assert.equal(forDiscord('# groß'), '\\# groß')
  assert.equal(forDiscord('-# klein'), '\\-# klein')
  assert.equal(nameForDiscord('DiscordFan'), 'Disc0rdFan')
  assert.equal(nameForDiscord('Clyde7'), 'Clide7')
  const names = {
    role: (role: string) => (role === '7' ? 'Helfer' : null),
    channel: (place: string) => (place === '8' ? 'bauen' : null),
    picture: 'Bild',
    file: 'Datei',
    when: () => '31. Dez., 20:00',
  }
  const said = (content: string, more = {}) =>
    forGame({ content, mentions: [{ id: '5', name: 'Mia' }], attachments: [], stickers: [], ...more }, names)
  assert.equal(said('**Hallo** <@5>, <@&7> in <#8>: <:huhn:99> <t:1:F>'), 'Hallo @Mia, @Helfer in #bauen: :huhn: 31. Dez., 20:00')
  assert.equal(said('Zeile 1\nZeile 2 §kgemein'), 'Zeile 1 Zeile 2 kgemein')
  assert.equal(said('', { attachments: [{ filename: 'a.png', type: 'image/png' }] }), '[Bild]')
  assert.equal(
    said('schau', { attachments: [{ filename: 'welt.zip', type: 'application/zip' }], stickers: ['Winken'] }),
    'schau [Datei: welt.zip] [Winken]',
  )
  assert.equal(said('x'.repeat(400)).length, 256)
})

test('ein falscher Token fällt sofort auf, ein richtiger verbindet', async () => {
  const { discord } = bench.services
  assert.equal((await info()).state, 'off')
  await assert.rejects(bench.emi.call('PUT', 'discord', { token: 'kein token' }), (error: Error & { fields?: object }) =>
    Boolean(error.fields && 'token' in error.fields),
  )
  await assert.rejects(bench.emi.call('PUT', 'discord', { token: `${BOT_TOKEN.slice(0, -1)}x` }), /kennt diesen Token nicht/)
  await bench.emi.call('PUT', 'discord', { token: BOT_TOKEN })
  const state = await until(async () => {
    const now = await info()
    return now.state === 'up' && now.guilds.length > 0 && now
  }, 'die Verbindung')
  assert.equal(discord.flags & (1 << 19), 1 << 19)
  assert.equal(state.problem, null)
  assert.deepEqual(
    state.guilds[0]!.channels.map(({ name, group, lacks }) => [name, group, lacks.length]),
    [
      ['minecraft', 'Text', 0],
      ['status', 'Text', 0],
      ['geheim', 'Text', 0],
    ],
  )
  assert.deepEqual(
    state.guilds[0]!.roles.map(({ name, color }) => [name, color]),
    [
      ['Spieler', null],
      ['Chef', null],
      ['Helfer', '#f5a524'],
      ['@everyone', null],
    ],
  )
  const invite = new URL(state.invite)
  assert.deepEqual([invite.searchParams.get('client_id'), invite.searchParams.get('scope')], [APP, 'bot applications.commands'])
  assert.ok(!JSON.stringify(state).includes(BOT_TOKEN))
  const [note] = await bench.emi.get<AuditEntry[]>('audit')
  assert.equal(german(note!.action), 'Discord verbunden')
})

test('ohne Recht im Kanal steht dort, was fehlt', async () => {
  const { discord } = bench.services
  const secret = guild.channels.find(({ name }) => name === 'geheim')!
  secret.permission_overwrites = [{ id: guild.id, type: 0, allow: '0', deny: String((1n << 10n) | (1n << 11n)) }]
  discord.emit('CHANNEL_UPDATE', { ...secret, guild_id: guild.id })
  const lacks = await until(async () => {
    const found = (await info()).guilds[0]!.channels.find(({ name }) => name === 'geheim')!.lacks
    return found.length > 0 && found
  }, 'das fehlende Recht')
  assert.deepEqual(lacks.map(german), ['Kanal ansehen', 'Nachrichten senden'])
})

test('Befehle gibt es nur dort, wo ein Server verbunden ist', async () => {
  const { discord } = bench.services
  assert.equal(discord.orders.size, 0)
  await assert.rejects(link({ channel: flake() }), /sieht der Bot nicht/)
  await assert.rejects(link({ guild: flake() }), /ist der Bot nicht/)
  await link({ crew: [], chiefs: [] })
  await until(() => discord.orders.get(guild.id)?.length === 3, 'drei Befehle')
  await link()
  const orders = await until(() => discord.orders.get(guild.id)?.length === 8 && discord.orders.get(guild.id), 'alle Befehle')
  assert.deepEqual(
    orders!.map(({ name }) => name),
    ['status', 'dates', 'key', 'start', 'stop', 'restart', 'whitelist', 'command'],
  )
  assert.equal((orders![5]!.name_localizations as Record<string, string>).de, 'neustart')
  const before = discord.calls.length
  await bench.panel.discord!.tick()
  assert.ok(!discord.calls.slice(before).some(({ path }) => path.endsWith('/commands')))
})

test('der Chat läuft in beide Richtungen', async () => {
  const { discord } = bench.services
  bench.panel.servers.send(id, 'testchat Emi Kommt alle_mal her @everyone')
  const said = await until(() => discord.in(channel).find(({ body }) => String(body.content).includes('Kommt')), 'die Nachricht')
  assert.equal(said.body.content, 'Kommt alle\\_mal her @everyone')
  assert.equal(said.body.username, 'Emi')
  assert.match(String(said.body.avatar_url), /^https:\/\/mc-heads\.net\/avatar\/[\da-f-]{36}\/128$/)
  assert.deepEqual(said.body.allowed_mentions, { parse: [] })
  assert.equal(discord.hooks.length, 1)

  sent = []
  discord.say(guild, channel, emily, 'Bin <@1> gleich da', { mentions: [{ ...mia, id: '1' }] })
  const line = await until(() => sent.find((command) => command.startsWith('tellraw')), 'die Zeile im Spiel')
  const { extra } = JSON.parse(line.replace('tellraw @a ', '')) as { extra: { text: string }[] }
  assert.equal(extra.map(({ text }) => text).join(''), '[Discord] Emily die Baumeisterin: Bin @Mia gleich da')
  const events = await bench.emi.get<{ kind: string; player: string }[]>(`servers/${id}/events`)
  assert.ok(events.some(({ kind, player }) => kind === 'chat' && player === '[Discord] Emily die Baumeisterin'))

  sent = []
  discord.say(guild, discord.channel(guild, 'status'), emily, 'falscher Kanal')
  discord.say(guild, channel, { ...discord.bot, id: '9' }, 'ein anderer Bot')
  bench.panel.servers.send(id, 'testchat Emi nochmal')
  await until(() => textsIn(channel).includes('nochmal'), 'die zweite Nachricht')
  await sleep(60)
  assert.ok(!sent.some((command) => command.startsWith('tellraw')))
})

test('viele Zeilen auf einmal werden zusammengefasst, und Bremsen hält niemanden auf', async () => {
  const { discord } = bench.services
  discord.slow = 2
  const before = discord.in(channel).length
  for (let index = 1; index <= 12; index++) bench.panel.servers.send(id, `testchat Emi Zeile ${index}`)
  await until(() => textsIn(channel).join('\n').includes('Zeile 12'), 'die letzte Zeile')
  const fresh = textsIn(channel).slice(before)
  assert.equal(fresh.join('\n'), Array.from({ length: 12 }, (_, index) => `Zeile ${index + 1}`).join('\n'))
  assert.ok(fresh.length < 6, String(fresh.length))
})

test('fehlt das Recht für Webhooks, schreibt der Bot selbst', async () => {
  const { discord } = bench.services
  const status = discord.channel(guild, 'status')
  const place = guild.channels.find((entry) => entry.id === status)!
  place.permission_overwrites = [{ id: guild.id, type: 0, allow: '0', deny: String(1n << 29n) }]
  await link({ channel: status })
  bench.panel.servers.send(id, 'testchat Emi ohne Webhook')
  await until(() => textsIn(status).includes('**Emi** ohne Webhook'), 'die Nachricht vom Bot')
  place.permission_overwrites = []
  await link()
})

test('Beitritte, Tode und Fortschritte stehen im Kanal', async () => {
  const { panel } = bench
  panel.servers.send(id, 'testjoin Mia_7')
  await until(() => textsIn(channel).some((text) => text.startsWith('-# Mia\\_7 ist da, 2 von')), 'der Beitritt')
  panel.servers.send(id, 'testline Mia_7 fell from a high place')
  await until(() => textsIn(channel).some((text) => text.includes('Mia\\_7 fell from a high place')), 'der Tod')
  panel.servers.send(id, 'testline Mia_7 has made the advancement [Diamonds!]')
  await until(() => textsIn(channel).some((text) => text.includes('Mia\\_7 hat „Diamonds!“ geschafft')), 'der Fortschritt')
  panel.servers.send(id, 'testleave Mia_7')
  await until(() => textsIn(channel).some((text) => text.startsWith('-# Mia\\_7 ist weg')), 'der Abschied')
})

test('/status zeigt Karte, Adresse und den nächsten Termin', async () => {
  const { discord } = bench.services
  const at = Date.now() + 3 * 3_600_000
  await bench.emi.post(`servers/${id}/meeting/dates`, {
    title: 'Bauabend',
    text: '',
    at,
    minutes: 60,
    weekly: false,
    remind: false,
    wake: false,
  })
  const { data } = await discord.order(guild, channel, mia, 'status')
  const [card] = data.embeds as { title: string; description: string; fields: { name: string; value: string }[] }[]
  assert.equal(card!.title, 'Survival')
  assert.equal(card!.description, '**Läuft**, 1 von 20 online\nEmi')
  assert.deepEqual(
    card!.fields.map(({ name, value }) => [name, value]),
    [
      ['Adresse', '`mc.example.com`'],
      ['Version', 'Paper 26.4.1'],
      ['Nächster Termin', `Bauabend, <t:${Math.round(at / 1000)}:F>`],
    ],
  )
  const dates = await discord.order(guild, channel, mia, 'dates')
  assert.match(JSON.stringify(dates.data), /Bauabend.*:F>.*:R>/)
})

test('steuern darf nur, wer die Rolle hat', async () => {
  const { discord } = bench.services
  const refused = await discord.order(guild, channel, mia, 'whitelist', { name: 'Lea' })
  assert.deepEqual([refused.data.content, refused.data.flags], ['Dafür fehlt dir auf Discord die Rolle.', 64])
  const done = await discord.order(guild, channel, emily, 'whitelist', { name: 'Lea' })
  assert.equal(done.data.content, '**Lea** steht jetzt auf der Whitelist.')
  assert.ok(sent.includes('whitelist add Lea'), sent.join(' | '))
  const [note] = await bench.emi.get<AuditEntry[]>('audit')
  assert.deepEqual(
    [note!.user, german(note!.action), german(note!.detail)],
    ['Emily die Baumeisterin (Discord)', 'Auf die Whitelist gesetzt', 'Lea'],
  )

  const console = await discord.order(guild, channel, emily, 'command', { text: '/list' })
  assert.equal(console.data.content, 'Dafür fehlt dir auf Discord die Rolle.')
  const boss = discord.person(guild, 'Lea', ['Chef'])
  const list = await discord.order(guild, channel, boss, 'command', { text: '/list' })
  assert.match(String(list.data.content), /^`list`\n```\nThere are 1 of a max of 20 players online: Emi\n```$/)
  assert.equal(list.data.flags, 64)
})

test('eine Anfrage nimmst du mit einem Knopf an', async () => {
  const { discord } = bench.services
  await change({ page: { ...NO_PAGE, on: true, slug: 'survival', requests: true } })
  await bench.visitor().post('public/survival/requests', { name: 'Mia', text: 'Ich baue *gern*' })
  const card = await cardIn(channel, 'Mia möchte mitspielen')
  assert.equal((card.body.embeds as { description: string }[])[0]!.description, 'Ich baue \\*gern\\*')
  assert.equal((await discord.click(guild, mia, card, 'Annehmen')).data.content, 'Dafür fehlt dir auf Discord die Rolle.')
  const { type, data } = await discord.click(guild, emily, card, 'Annehmen')
  assert.equal(type, 6)
  assert.deepEqual(data.components, [])
  assert.equal((data.embeds as { footer: { text: string } }[])[0]!.footer.text, 'Angenommen von Emily die Baumeisterin')
  const [request] = (await bench.emi.get<Meeting>(`servers/${id}/meeting`)).requests
  assert.deepEqual([request!.name, request!.state, request!.by], ['Mia', 'yes', 'Emily die Baumeisterin (Discord)'])
  const again = await discord.click(guild, emily, card, 'Ablehnen')
  assert.equal((again.data.embeds as { footer: { text: string } }[])[0]!.footer.text, 'Darüber ist schon entschieden')
})

test('wer vor der Tür steht, kommt mit einem Knopf rein', async () => {
  const { discord } = bench.services
  await link({ events: ['knock'] })
  await bench.emi.call('PUT', `servers/${id}/whitelist`, { on: true })
  bench.panel.servers.send(id, 'testrefuse Emily')
  const card = await cardIn(channel, 'Emily wollte auf Survival')
  assert.equal((await discord.click(guild, mia, card, 'Zulassen')).data.content, 'Dafür fehlt dir auf Discord die Rolle.')
  const { data } = await discord.click(guild, emily, card, 'Zulassen')
  assert.equal((data.embeds as { footer: { text: string } }[])[0]!.footer.text, 'Zugelassen von Emily die Baumeisterin')
  const { guests } = await bench.emi.get<GateState>(`servers/${id}/gate`)
  assert.deepEqual(
    guests.filter(({ name }) => name === 'Emily').map(({ how, by }) => [how, by]),
    [['knock', 'Emily die Baumeisterin (Discord)']],
  )
  await bench.emi.post(`servers/${id}/gate/expel`, { uuids: guests.map(({ uuid }) => uuid) })
})

test('mit der Rolle trägt man sich selbst ein, und ohne sie steht man nicht mehr drauf', async () => {
  const { discord } = bench.services
  const names = async () => (await bench.emi.get<GateState>(`servers/${id}/gate`)).guests.map(({ name }) => name).sort()
  const role = discord.role(guild, 'Spieler')
  await link({ players: [role] })
  await until(() => discord.orders.get(guild.id)?.some(({ name }) => name === 'join'), 'den Befehl')
  const lea = discord.person(guild, 'Lea', ['Spieler'])
  const emi = discord.person(guild, 'Emi', ['Spieler'])
  const join = async (person: FakeUser, name: string) =>
    String((await discord.order(guild, channel, person, 'join', { name })).data.content)
  assert.equal(await join(mia, 'Mia'), 'Dafür fehlt dir auf Discord die Rolle.')
  assert.equal(await join(lea, 'Lea'), '**Lea** steht jetzt auf der Whitelist von **Survival**.')
  assert.equal(await join(emi, 'lea'), '**lea** hat sich hier schon jemand anderes eingetragen.')
  assert.match(await join(emi, 'Gibtsnicht'), /gibt es nicht/)
  assert.deepEqual(await names(), ['Lea'])
  assert.equal(await join(lea, 'Emily'), '**Emily** steht jetzt auf der Whitelist von **Survival**.')
  assert.deepEqual(await names(), ['Emily'], 'ein Name je Person')
  await join(emi, 'Mia')
  await bench.panel.discord!.sweep()
  assert.deepEqual(await names(), ['Emily', 'Mia'])
  guild.members.find(({ user }) => user.id === lea.id)!.roles = []
  guild.members = guild.members.filter(({ user }) => user.id !== emi.id)
  await bench.panel.discord!.sweep()
  assert.deepEqual(await names(), [])
  await link()
})

test('die Statusnachricht bleibt eine und zeigt den Knopf, der gerade passt', async () => {
  const { discord } = bench.services
  const board = discord.channel(guild, 'status')
  await link({ board })
  const posted = await until(() => discord.in(board).find(({ body }) => Array.isArray(body.embeds)), 'die Statusnachricht')
  const labels = () =>
    (posted.body.components as { components: { label: string }[] }[]).flatMap((row) => row.components.map(({ label }) => label))
  assert.deepEqual(labels(), ['Neu starten', 'Stoppen'])
  const asked = await discord.click(guild, emily, posted, 'Stoppen')
  assert.equal(asked.data.content, 'Dort sind gerade Emi. Trotzdem?')
  const sure = await discord.click(guild, emily, { ...posted, body: asked.data }, 'Trotzdem stoppen')
  assert.match(String(sure.data.content), /^\*\*Survival\*\* stoppt jetzt\.$/)
  await bench.reach(id, 'stopped')
  await bench.panel.discord!.tick()
  await until(() => labels()[0] === 'Starten', 'der Knopf zum Starten')
  assert.ok(posted.edits > 0)
  discord.messages.splice(discord.messages.indexOf(posted), 1)
  await discord.order(guild, channel, emily, 'start')
  await bench.reach(id, 'running')
  await bench.panel.discord!.tick()
  const fresh = await until(() => discord.in(board).find(({ body }) => Array.isArray(body.embeds)), 'die neue Statusnachricht')
  assert.notEqual(fresh.id, posted.id)
  await link()
})

test('nach einem Absturz startest du den Server aus Discord', async () => {
  const { discord } = bench.services
  await change({ crash: 'stay' })
  bench.panel.servers.send(id, 'testcrash')
  const card = await cardIn(channel, 'Survival ist abgestürzt')
  const { data } = await discord.click(guild, emily, card, 'Starten')
  assert.match(String(data.content), /startet jetzt/)
  await bench.reach(id, 'running')
})

test('eine abgerissene Verbindung geht weiter, ohne dass etwas fehlt', async () => {
  const { discord } = bench.services
  const { state } = await info()
  assert.equal(state, 'up')
  const sessions = discord.sessions()
  discord.drop(4000)
  await until(() => discord.lines() === 0, 'der Abriss')
  sent = []
  discord.say(guild, channel, emily, 'mittendrin')
  await until(() => sent.some((command) => command.includes('mittendrin')), 'die verpasste Nachricht', 6000)
  assert.equal(discord.sessions(), sessions)
  discord.forgetSessions()
  discord.drop(4000)
  await until(async () => discord.lines() === 0, 'der zweite Abriss')
  await until(() => discord.lines() === 1 && discord.sessions() === 1, 'die neue Sitzung', 9000)
  await until(async () => (await info()).state === 'up', 'die Verbindung')
})

test('ohne die Freigabe für Nachrichten gehen Befehle trotzdem', async () => {
  const { discord } = bench.services
  discord.flags = 0
  discord.canEditFlags = false
  await bench.emi.call('PUT', 'discord', { token: BOT_TOKEN })
  const state = await until(
    async () => {
      const now = await info()
      return now.state === 'up' && now
    },
    'die Verbindung',
    6000,
  )
  assert.match(german(state.problem!), /Message Content Intent/)
  assert.equal(state.links.length, 1)
  const { data } = await discord.order(guild, channel, mia, 'status')
  assert.ok(data.embeds)
  discord.canEditFlags = true
})

test('ein zurückgezogener Token meldet sich, Trennen räumt auf', async () => {
  const { discord } = bench.services
  discord.drop(4004)
  const state = await until(async () => {
    const now = await info()
    return now.state === 'refused' && now
  }, 'die Absage')
  assert.equal(german(state.problem!), 'Discord kennt diesen Token nicht')
  await bench.emi.call('PUT', 'discord', { token: BOT_TOKEN })
  await until(async () => (await info()).state === 'up', 'die Verbindung')
  await bench.emi.call('DELETE', `discord/links/${id}`)
  await until(() => discord.orders.get(guild.id)?.length === 0, 'keine Befehle mehr')
  await bench.emi.call('DELETE', 'discord')
  assert.deepEqual(await info().then(({ state, app, links }) => [state, app, links]), ['off', null, []])
  await until(() => discord.lines() === 0, 'das Ende der Leitung')
})
