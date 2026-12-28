import { randomUUID } from 'node:crypto'
import { MANAGED } from '../shared/properties.ts'
import { SOFTWARE_INFO } from '../shared/software.ts'
import { m } from '../shared/speech.ts'
import type { Plan, Template, TemplateSource } from '../shared/types.ts'
import type { Content } from './content.ts'
import type { Database } from './db.ts'
import { missing, Refusal } from './errors.ts'
import { readProperties } from './properties.ts'
import type { Servers } from './servers.ts'
import type { Tasks } from './tasks.ts'

const OWN = new Set<string>([...MANAGED, 'motd', 'level-seed', 'white-list', 'enforce-whitelist'])
const PRIVATE = /password|secret|port$|^resource-pack|^initial-/

interface Row {
  id: string
  name: string
  text: string
  record: string
  created_at: number
}

export type Templates = ReturnType<typeof createTemplates>

export function createTemplates({ db, servers, content, tasks }: { db: Database; servers: Servers; content: Content; tasks: Tasks }) {
  const read = ({ id, name, text, record, created_at: createdAt }: Row): Template => ({
    id,
    name,
    text,
    createdAt,
    ...(JSON.parse(record) as TemplateSource),
  })
  const find = (id: string) => {
    const row = db.get<Row>('SELECT * FROM templates WHERE id = ?', id)
    if (!row) throw missing(m`Diese Vorlage`)
    return row
  }
  const nameFree = (name: string, id: string) => {
    if (db.get('SELECT id FROM templates WHERE name = ? AND id <> ?', name, id))
      throw new Refusal(409, m`Den Namen gibt es schon`, { name: m`Den Namen gibt es schon` })
  }

  return {
    async planOf(server: string): Promise<TemplateSource> {
      const { stored } = servers.need(server)
      if (!stored.ready || stored.software === 'custom')
        throw new Refusal(409, m`Aus diesem Server wird keine Vorlage. Headland kennt seine Software nicht.`)
      const {
        name: _name,
        group: _group,
        port: _port,
        extraPorts: _extra,
        memory,
        listed: _listed,
        note: _note,
        ...settings
      } = stored.settings
      const { proxy, content: kind } = SOFTWARE_INFO[stored.software]
      const properties = proxy ? {} : await readProperties(servers.folderOf(server))
      const files = kind ? (await content.list(server)).files : []
      return {
        software: stored.software,
        version: stored.version,
        memory,
        plan: {
          settings,
          properties: Object.fromEntries(Object.entries(properties).filter(([key]) => !OWN.has(key) && !PRIVATE.test(key))),
          content: files.flatMap(({ source, project, enabled, name }) =>
            source && project && enabled ? [{ source, project, title: name }] : [],
          ),
          tasks: tasks.list(server).map(({ name, on, trigger, steps }) => ({ name, on, trigger, steps })),
        } satisfies Plan,
      }
    },
    list: (): Template[] => db.all<Row>('SELECT * FROM templates ORDER BY name').map(read),
    get: (id: string): Template => read(find(id)),
    add(name: string, text: string, source: TemplateSource) {
      nameFree(name, '')
      const id = randomUUID()
      db.run(
        'INSERT INTO templates (id, name, text, record, created_at) VALUES (?, ?, ?, ?, ?)',
        id,
        name,
        text,
        JSON.stringify(source),
        Date.now(),
      )
      return id
    },
    change(id: string, name: string, text: string, newest: boolean) {
      const before = read(find(id))
      nameFree(name, id)
      const { software, version, memory, plan } = before
      const record: TemplateSource = { software, version: newest ? null : (version ?? null), memory, plan }
      db.run('UPDATE templates SET name = ?, text = ?, record = ? WHERE id = ?', name, text, JSON.stringify(record), id)
    },
    remove(id: string) {
      const { name } = find(id)
      db.run('DELETE FROM templates WHERE id = ?', id)
      return name
    },
  }
}
