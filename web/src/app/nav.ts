import { SOFTWARE_INFO } from '@shared/software.ts'
import { may, type Area, type Right } from '@shared/rights.ts'
import type { Me, Server } from '@shared/types.ts'
import { t } from '../lib/i18n.ts'

export interface NavPage {
  to: string
  title: string
}

export const ADMIN = '/verwaltung'

type Seat = Pick<Me, 'admin' | 'rights' | 'quota'>
export const isStaff = ({ admin, rights }: Seat) => admin || rights.some((right) => right !== 'create')
export const has = ({ admin, rights }: Seat, right: Right) => admin || rights.includes(right)
export const canCreate = (me: Seat) => has(me, 'create') || me.quota !== null

export const mainPages = (me: Seat): NavPage[] => [
  { to: '/', title: t`Übersicht` },
  { to: '/server', title: t`Server¦mehrere` },
  ...(canCreate(me) ? [{ to: '/modpacks', title: t`Modpacks` }] : []),
]

export const lowerPages = (me: Seat): NavPage[] => [
  ...(isStaff(me) ? [{ to: ADMIN, title: t`Verwaltung` }] : []),
  { to: '/konto', title: t`Konto` },
]

const ADMIN_PAGES: { path: string; title: string; right: Right | 'admin' | null }[] = [
  { path: '', title: t`Lage`, right: null },
  { path: '/nodes', title: t`Nodes`, right: 'nodes' },
  { path: '/server', title: t`Server¦mehrere`, right: 'nodes' },
  { path: '/vorlagen', title: t`Vorlagen`, right: 'create' },
  { path: '/personen', title: t`Personen`, right: 'people' },
  { path: '/rollen', title: t`Rollen`, right: 'admin' },
  { path: '/anmeldung', title: t`Anmeldung`, right: 'settings' },
  { path: '/aussehen', title: t`Aussehen`, right: 'look' },
  { path: '/hinweise', title: t`Hinweise`, right: 'look' },
  { path: '/melden', title: t`Benachrichtigungen`, right: 'settings' },
  { path: '/discord', title: 'Discord', right: 'settings' },
  { path: '/ki', title: t`KI`, right: 'settings' },
  { path: '/fernsicherung', title: t`Fernsicherung`, right: 'settings' },
  { path: '/protokoll', title: t`Protokoll`, right: 'audit' },
  { path: '/einstellungen', title: t`Einstellungen`, right: 'settings' },
]
export const adminPages = (me: Seat): NavPage[] =>
  isStaff(me)
    ? ADMIN_PAGES.filter(({ right }) => right === null || (right === 'admin' ? me.admin : has(me, right))).map(({ path, title }) => ({
        to: `${ADMIN}${path}`,
        title,
      }))
    : []
export const inAdmin = (pathname: string) => pathname === ADMIN || pathname.startsWith(`${ADMIN}/`)

const contentTitle = (server: Server) => (SOFTWARE_INFO[server.software].content === 'mod' ? t`Mods` : t`Plugins`)

const SERVER_PAGES: { path: string; title: string | ((server: Server) => string); area?: Area; shown?: (server: Server) => boolean }[] = [
  { path: '', title: t`Konsole` },
  { path: '/netzwerk', title: t`Netzwerk`, area: 'settings', shown: ({ software }) => SOFTWARE_INFO[software].proxy },
  { path: '/spieler', title: t`Spieler` },
  { path: '/whitelist', title: t`Whitelist`, area: 'players', shown: ({ software }) => !SOFTWARE_INFO[software].proxy },
  { path: '/chat', title: t`Chat`, shown: ({ software }) => !SOFTWARE_INFO[software].proxy },
  { path: '/spielleitung', title: t`Spielleitung`, area: 'players', shown: ({ software }) => !SOFTWARE_INFO[software].proxy },
  { path: '/treffpunkt', title: t`Treffpunkt` },
  { path: '/karte', title: t`Karte`, shown: ({ software }) => !SOFTWARE_INFO[software].proxy },
  { path: '/inhalte', title: contentTitle, area: 'content', shown: ({ software }) => SOFTWARE_INFO[software].content !== null },
  { path: '/welten', title: t`Welten`, area: 'worlds', shown: ({ software }) => !SOFTWARE_INFO[software].proxy },
  { path: '/dateien', title: t`Dateien`, area: 'files' },
  { path: '/datenbanken', title: t`Datenbanken`, area: 'databases' },
  { path: '/backups', title: t`Backups`, area: 'backups' },
  { path: '/aufgaben', title: t`Aufgaben`, area: 'tasks' },
  { path: '/leistung', title: t`Leistung` },
  { path: '/rueckblick', title: t`Rückblick`, shown: ({ software }) => !SOFTWARE_INFO[software].proxy },
  { path: '/einstellungen', title: t`Einstellungen`, area: 'settings' },
]

export const serverPages = (server: Server): NavPage[] =>
  SERVER_PAGES.filter(({ area, shown }) => (!area || may(server, area)) && (!shown || shown(server))).map(({ path, title }) => ({
    to: `/server/${server.id}${path}`,
    title: typeof title === 'string' ? title : title(server),
  }))

export const serverIdIn = (pathname: string) => /^\/server\/([a-z0-9]{8})(?:\/|$)/.exec(pathname)?.[1] ?? null

export function titleFor(pathname: string, me: Seat, server: Server | undefined): string | null {
  const page = [...mainPages(me), ...lowerPages(me), ...adminPages(me), { to: '/server/neu', title: t`Server anlegen` }].find(
    ({ to }) => to === pathname,
  )
  if (page) return page.title
  const inside = server && serverPages(server).find(({ to }) => to === pathname)
  return server ? `${inside && inside.to !== `/server/${server.id}` ? `${inside.title} – ` : ''}${server.name}` : null
}
