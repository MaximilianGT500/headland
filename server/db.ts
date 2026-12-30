import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite'

const STEPS = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, password TEXT NOT NULL, admin INTEGER NOT NULL,
    totp TEXT, language TEXT, created_at INTEGER NOT NULL, seen_at INTEGER
  ) STRICT;
  CREATE TABLE recovery (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, hash TEXT NOT NULL, PRIMARY KEY (user_id, hash)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE sessions (
    hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL, seen_at INTEGER NOT NULL, ip TEXT NOT NULL, agent TEXT NOT NULL
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE servers (id TEXT PRIMARY KEY, name TEXT NOT NULL, record TEXT NOT NULL, created_at INTEGER NOT NULL) STRICT;
  CREATE TABLE access (
    server_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    level TEXT NOT NULL, PRIMARY KEY (user_id, server_id)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE keys (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE,
    hint TEXT NOT NULL, level TEXT NOT NULL, server_id TEXT,
    created_at INTEGER NOT NULL, used_at INTEGER, expires_at INTEGER
  ) STRICT;
  CREATE TABLE doorkeys (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, kind TEXT NOT NULL,
    data TEXT NOT NULL, print TEXT NOT NULL, created_at INTEGER NOT NULL, used_at INTEGER, UNIQUE (user_id, data)
  ) STRICT;
  CREATE TABLE tasks (
    id TEXT PRIMARY KEY, server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, record TEXT NOT NULL,
    ran_at INTEGER, result TEXT
  ) STRICT;
  CREATE TABLE players (
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, uuid TEXT NOT NULL, name TEXT NOT NULL,
    first_at INTEGER NOT NULL, last_at INTEGER NOT NULL, seconds INTEGER NOT NULL DEFAULT 0, ip TEXT,
    PRIMARY KEY (server_id, uuid)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE visits (
    id INTEGER PRIMARY KEY, server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, uuid TEXT NOT NULL,
    joined_at INTEGER NOT NULL, left_at INTEGER
  ) STRICT;
  CREATE INDEX visits_by_player ON visits (server_id, uuid, joined_at);
  CREATE INDEX visits_by_time ON visits (joined_at);
  CREATE TABLE events (
    id INTEGER PRIMARY KEY, server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, at INTEGER NOT NULL,
    kind TEXT NOT NULL, player TEXT, text TEXT NOT NULL
  ) STRICT;
  CREATE INDEX events_by_server ON events (server_id, id);
  CREATE INDEX events_by_time ON events (at);
  CREATE TABLE metrics (
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, at INTEGER NOT NULL, cpu REAL NOT NULL, used INTEGER NOT NULL,
    tick REAL, players INTEGER NOT NULL, PRIMARY KEY (server_id, at)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE content (
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, path TEXT NOT NULL, stamp TEXT NOT NULL, record TEXT NOT NULL,
    PRIMARY KEY (server_id, path)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE backups (
    id TEXT PRIMARY KEY, server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, at INTEGER NOT NULL, note TEXT NOT NULL,
    reason TEXT NOT NULL, size INTEGER NOT NULL, added INTEGER NOT NULL, files INTEGER NOT NULL, kept INTEGER NOT NULL DEFAULT 0,
    checked_at INTEGER, damaged INTEGER NOT NULL DEFAULT 0, away_at INTEGER
  ) STRICT;
  CREATE INDEX backups_by_server ON backups (server_id, at);
  CREATE TABLE databases (
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, name TEXT NOT NULL, password TEXT NOT NULL,
    created_at INTEGER NOT NULL, PRIMARY KEY (server_id, name)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE audit (
    id INTEGER PRIMARY KEY, at INTEGER NOT NULL, user TEXT NOT NULL, server_id TEXT, server_name TEXT, action TEXT NOT NULL,
    detail TEXT NOT NULL, ip TEXT NOT NULL
  ) STRICT;
  CREATE INDEX audit_by_server ON audit (server_id, id);
  CREATE TABLE invites (
    id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, admin INTEGER NOT NULL, servers TEXT NOT NULL, expires_at INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE nodes (
    id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, address TEXT NOT NULL, port INTEGER NOT NULL, players TEXT NOT NULL,
    secret TEXT NOT NULL, created_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE remote (
    server_id TEXT PRIMARY KEY, node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE, record TEXT NOT NULL
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT, WITHOUT ROWID;
  `,
  `
  CREATE TABLE roles (
    id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, rights TEXT NOT NULL, every TEXT, created_at INTEGER NOT NULL
  ) STRICT;
  ALTER TABLE users ADD COLUMN role_id TEXT REFERENCES roles(id) ON DELETE SET NULL;
  ALTER TABLE users ADD COLUMN note TEXT NOT NULL DEFAULT '';
  ALTER TABLE users ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE users ADD COLUMN quota TEXT;
  ALTER TABLE users ADD COLUMN look TEXT;
  ALTER TABLE access ADD COLUMN areas TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE access ADD COLUMN owner INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE invites ADD COLUMN role_id TEXT REFERENCES roles(id) ON DELETE CASCADE;
  ALTER TABLE invites ADD COLUMN quota TEXT;
  CREATE TABLE resets (
    hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID;
  ALTER TABLE nodes ADD COLUMN place TEXT NOT NULL DEFAULT '';
  ALTER TABLE nodes ADD COLUMN open INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE nodes ADD COLUMN paused INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE nodes ADD COLUMN cap INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE hosts (
    node TEXT NOT NULL, at INTEGER NOT NULL, up INTEGER NOT NULL, cpu REAL, used INTEGER, reserved INTEGER, disk INTEGER,
    PRIMARY KEY (node, at)
  ) STRICT, WITHOUT ROWID;
  `,
  `
  CREATE INDEX events_told ON events (server_id, id) WHERE kind <> 'chat' AND kind <> 'command';
  ALTER TABLE sessions ADD COLUMN strong INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE passkeys (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, key TEXT NOT NULL,
    alg INTEGER NOT NULL, counter INTEGER NOT NULL, created_at INTEGER NOT NULL, used_at INTEGER
  ) STRICT;
  CREATE INDEX passkeys_by_user ON passkeys (user_id);
  CREATE TABLE bonds (
    entry TEXT NOT NULL, subject TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL,
    created_at INTEGER NOT NULL, used_at INTEGER, PRIMARY KEY (entry, subject), UNIQUE (user_id, entry)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE templates (
    id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, text TEXT NOT NULL, record TEXT NOT NULL, created_at INTEGER NOT NULL
  ) STRICT;
  `,
  `
  CREATE TABLE ai_use (
    day TEXT NOT NULL, user_id TEXT NOT NULL, service TEXT NOT NULL, asks INTEGER NOT NULL, input INTEGER NOT NULL, output INTEGER NOT NULL,
    PRIMARY KEY (day, user_id, service)
  ) STRICT, WITHOUT ROWID;
  `,
  `
  CREATE TABLE places (
    id TEXT PRIMARY KEY, server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, title TEXT NOT NULL, color TEXT NOT NULL,
    world TEXT NOT NULL, dimension TEXT NOT NULL, x INTEGER NOT NULL, y INTEGER, z INTEGER NOT NULL, by_name TEXT NOT NULL, at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX places_by_server ON places (server_id, at);
  CREATE TABLE rewarded (
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, uuid TEXT NOT NULL, reward TEXT NOT NULL, mark INTEGER NOT NULL,
    PRIMARY KEY (server_id, uuid, reward)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE polls (
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, at INTEGER NOT NULL, record TEXT NOT NULL, PRIMARY KEY (server_id, at)
  ) STRICT, WITHOUT ROWID;
  `,
  `
  CREATE TABLE fetched (
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, uuid TEXT NOT NULL, kit TEXT NOT NULL, at INTEGER NOT NULL,
    PRIMARY KEY (server_id, uuid, kit)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE remarks (
    id TEXT PRIMARY KEY, server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, uuid TEXT NOT NULL, name TEXT NOT NULL,
    kind TEXT NOT NULL, text TEXT NOT NULL, by_name TEXT NOT NULL, at INTEGER NOT NULL, until INTEGER
  ) STRICT;
  CREATE INDEX remarks_by_person ON remarks (server_id, uuid, at);
  CREATE TABLE letters (
    id TEXT PRIMARY KEY, server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, to_name TEXT NOT NULL COLLATE NOCASE,
    from_name TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX letters_by_name ON letters (server_id, to_name);
  CREATE TABLE dates (
    id TEXT PRIMARY KEY, server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, record TEXT NOT NULL, told INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE INDEX dates_by_server ON dates (server_id);
  CREATE TABLE requests (
    id TEXT PRIMARY KEY, server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, name TEXT NOT NULL COLLATE NOCASE,
    text TEXT NOT NULL, at INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'open', by_name TEXT NOT NULL DEFAULT ''
  ) STRICT;
  CREATE INDEX requests_by_server ON requests (server_id, at);
  CREATE TABLE pushes (
    endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, record TEXT NOT NULL, at INTEGER NOT NULL
  ) STRICT;
  `,
  `
  CREATE TABLE contests (
    id TEXT PRIMARY KEY, server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, date_id TEXT, date_at INTEGER,
    at INTEGER NOT NULL, record TEXT NOT NULL, state TEXT NOT NULL
  ) STRICT;
  CREATE INDEX contests_by_server ON contests (server_id, at);
  `,
  `
  CREATE TABLE gates (
    server_id TEXT PRIMARY KEY REFERENCES servers(id) ON DELETE CASCADE, lost INTEGER NOT NULL, ticked INTEGER NOT NULL, door TEXT
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE guests (
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, uuid TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE,
    how TEXT NOT NULL, by_name TEXT NOT NULL, at INTEGER NOT NULL, until INTEGER, kept INTEGER NOT NULL DEFAULT 0, away INTEGER,
    note TEXT NOT NULL DEFAULT '', seen INTEGER NOT NULL, lost INTEGER NOT NULL DEFAULT 0, warned INTEGER NOT NULL DEFAULT 0, gift TEXT, daily INTEGER,
    PRIMARY KEY (server_id, uuid)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE knocks (
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, name TEXT NOT NULL COLLATE NOCASE, uuid TEXT, count INTEGER NOT NULL,
    first_at INTEGER NOT NULL, last_at INTEGER NOT NULL, quiet INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (server_id, name)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE queue (
    id TEXT PRIMARY KEY, server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, name TEXT NOT NULL COLLATE NOCASE,
    how TEXT NOT NULL, by_name TEXT NOT NULL, at INTEGER NOT NULL, wish TEXT NOT NULL, UNIQUE (server_id, name)
  ) STRICT;
  CREATE TABLE gatelog (
    id INTEGER PRIMARY KEY, server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, at INTEGER NOT NULL, what TEXT NOT NULL,
    name TEXT NOT NULL COLLATE NOCASE, how TEXT, by_name TEXT NOT NULL
  ) STRICT;
  CREATE INDEX gatelog_by_server ON gatelog (server_id, id);
  CREATE TABLE gatekeys (
    id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, record TEXT NOT NULL, by_name TEXT NOT NULL, at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE keyuses (
    key_id TEXT NOT NULL REFERENCES gatekeys(id) ON DELETE CASCADE, uuid TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL,
    way TEXT NOT NULL, PRIMARY KEY (key_id, uuid)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE news (
    id INTEGER PRIMARY KEY, at INTEGER NOT NULL, event TEXT NOT NULL, server_id TEXT, server_name TEXT, title TEXT NOT NULL,
    text TEXT NOT NULL, player TEXT, face TEXT, ref TEXT, user_id TEXT REFERENCES users(id) ON DELETE CASCADE, done TEXT
  ) STRICT;
  CREATE INDEX news_by_time ON news (at);
  `,
]

export type Database = ReturnType<typeof openDatabase>

export function openDatabase(file: string) {
  const db = new DatabaseSync(file)
  db.exec(
    'PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA temp_store = MEMORY; PRAGMA busy_timeout = 5000; PRAGMA cache_size = -16000; PRAGMA mmap_size = 134217728',
  )
  const statements = new Map<string, StatementSync>()
  const prepare = (sql: string) => {
    let statement = statements.get(sql)
    if (!statement) {
      statement = db.prepare(sql)
      statements.set(sql, statement)
    }
    return statement
  }
  const tx = <T>(work: () => T): T => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  const { user_version: done } = db.prepare('PRAGMA user_version').get() as { user_version: number }
  for (let step = done; step < STEPS.length; step++) {
    tx(() => {
      db.exec(STEPS[step]!)
      db.exec(`PRAGMA user_version = ${step + 1}`)
    })
  }

  const readSetting = <T>(key: string): T | null => {
    const row = prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
    return row ? (JSON.parse(row.value) as T) : null
  }

  return {
    all: <T>(sql: string, ...values: SQLInputValue[]) => prepare(sql).all(...values) as T[],
    get: <T>(sql: string, ...values: SQLInputValue[]) => prepare(sql).get(...values) as T | undefined,
    run: (sql: string, ...values: SQLInputValue[]) => Number(prepare(sql).run(...values).changes),
    add: (sql: string, ...values: SQLInputValue[]) => Number(prepare(sql).run(...values).lastInsertRowid),
    tx,
    readSetting,
    writeSetting: (key: string, value: unknown) =>
      void prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(
        key,
        JSON.stringify(value),
      ),
    close: () => {
      statements.clear()
      db.exec('PRAGMA optimize')
      db.close()
    },
  }
}
