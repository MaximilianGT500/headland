import { packText, unpackText, type Phrase, type Text, type Value } from '../shared/speech.ts'
import type { AuditEntry } from '../shared/types.ts'
import type { Database } from './db.ts'

const LONGEST = 400

export interface AuditNote {
  user: string
  ip: string
  server: string | null
  action: Text
  detail: Phrase | ''
}

export type Audit = ReturnType<typeof createAudit>

const short = (value: Value) => (typeof value === 'string' && value.length > LONGEST ? `${value.slice(0, LONGEST)}…` : value)

export function createAudit(db: Database, nameOf: (server: string) => string | null) {
  return {
    write: ({ user, ip, server, action, detail }: AuditNote) =>
      void db.run(
        'INSERT INTO audit (at, user, server_id, server_name, action, detail, ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
        Date.now(),
        user,
        server,
        server ? nameOf(server) : null,
        packText(action),
        packText(detail && 'values' in detail ? { ...detail, values: detail.values.map(short) } : detail),
        ip,
      ),
    list: (server: string | null, before: number) =>
      db
        .all<AuditEntry>(
          `SELECT id, at, user, server_id AS server, server_name AS serverName, action, detail, ip FROM audit
         WHERE id < ?1 AND (?2 IS NULL OR server_id = ?2) ORDER BY id DESC LIMIT 100`,
          before,
          server,
        )
        .map((entry) => ({ ...entry, action: unpackText(entry.action as string), detail: unpackText(entry.detail as string) })),
  }
}
