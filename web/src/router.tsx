import { createRootRoute, createRoute, createRouter, lazyRouteComponent } from '@tanstack/react-router'
import { Shell } from './app/shell.tsx'
import { t } from './lib/i18n.ts'
import { parseSearch, readSearch, stringifySearch } from './lib/search.ts'
import { Button } from './ui/controls.tsx'
import { Empty } from './ui/layout.tsx'

function Broken({ error }: { error: unknown }) {
  return (
    <Empty title={t`Die Seite konnte nicht angezeigt werden`} action={<Button onClick={() => location.reload()}>{t`Erneut laden`}</Button>}>
      {error instanceof Error ? error.message : String(error)}
    </Empty>
  )
}

const root = createRootRoute({
  component: Shell,
  validateSearch: readSearch,
  notFoundComponent: () => (
    <div data-ui="body" className="mt-4">
      <Empty title={t`Diese Seite gibt es nicht`}>{t`Wähl im Menü einen Bereich.`}</Empty>
    </div>
  ),
  errorComponent: ({ error }) => (
    <main className="px-4 sm:px-6 lg:px-10">
      <Broken error={error} />
    </main>
  ),
})

const page = <T extends Record<string, unknown>>(path: string, load: () => Promise<T>, name: keyof T & string) =>
  createRoute({ getParentRoute: () => root, path, component: lazyRouteComponent(load, name) })

export const router = createRouter({
  routeTree: root.addChildren([
    page('/', () => import('./pages/overview.tsx'), 'OverviewPage'),
    page('/start', () => import('./pages/start.tsx'), 'StartPage'),
    page('/server', () => import('./pages/servers.tsx'), 'ServersPage'),
    page('/server/neu', () => import('./pages/create.tsx'), 'CreatePage'),
    page('/server/$id', () => import('./pages/console.tsx'), 'ConsolePage'),
    page('/server/$id/netzwerk', () => import('./pages/network.tsx'), 'NetworkPage'),
    page('/server/$id/spieler', () => import('./pages/players.tsx'), 'PlayersPage'),
    page('/server/$id/whitelist', () => import('./pages/gate.tsx'), 'GatePage'),
    page('/server/$id/chat', () => import('./pages/chat.tsx'), 'ChatPage'),
    page('/server/$id/treffpunkt', () => import('./pages/meeting.tsx'), 'MeetingPage'),
    page('/server/$id/spielleitung', () => import('./pages/master.tsx'), 'MasterPage'),
    page('/server/$id/rueckblick', () => import('./pages/review.tsx'), 'ReviewPage'),
    page('/server/$id/karte', () => import('./pages/map.tsx'), 'MapPage'),
    page('/server/$id/inhalte', () => import('./pages/content.tsx'), 'ContentPage'),
    page('/server/$id/welten', () => import('./pages/worlds.tsx'), 'WorldsPage'),
    page('/server/$id/dateien', () => import('./pages/files.tsx'), 'FilesPage'),
    page('/server/$id/datenbanken', () => import('./pages/databases.tsx'), 'DatabasesPage'),
    page('/server/$id/backups', () => import('./pages/backups.tsx'), 'BackupsPage'),
    page('/server/$id/aufgaben', () => import('./pages/tasks.tsx'), 'TasksPage'),
    page('/server/$id/leistung', () => import('./pages/performance.tsx'), 'PerformancePage'),
    page('/server/$id/einstellungen', () => import('./pages/options.tsx'), 'OptionsPage'),
    page('/modpacks', () => import('./pages/modpacks.tsx'), 'ModpacksPage'),
    page('/verwaltung', () => import('./pages/admin.tsx'), 'AdminPage'),
    page('/verwaltung/nodes', () => import('./pages/nodes.tsx'), 'NodesPage'),
    page('/verwaltung/nodes/$node', () => import('./pages/node.tsx'), 'NodePage'),
    page('/verwaltung/server', () => import('./pages/fleet.tsx'), 'FleetPage'),
    page('/verwaltung/personen', () => import('./pages/people.tsx'), 'PeoplePage'),
    page('/verwaltung/rollen', () => import('./pages/roles.tsx'), 'RolesPage'),
    page('/verwaltung/anmeldung', () => import('./pages/entries.tsx'), 'EntriesPage'),
    page('/verwaltung/vorlagen', () => import('./pages/templates.tsx'), 'TemplatesPage'),
    page('/verwaltung/aussehen', () => import('./pages/look.tsx'), 'LookPage'),
    page('/verwaltung/hinweise', () => import('./pages/board.tsx'), 'BoardPage'),
    page('/verwaltung/melden', () => import('./pages/notifications.tsx'), 'NotificationsPage'),
    page('/verwaltung/discord', () => import('./pages/discord.tsx'), 'DiscordPage'),
    page('/verwaltung/ki', () => import('./pages/ai.tsx'), 'AiPage'),
    page('/verwaltung/fernsicherung', () => import('./pages/depot.tsx'), 'DepotPage'),
    page('/verwaltung/protokoll', () => import('./pages/audit.tsx'), 'AuditPage'),
    page('/verwaltung/einstellungen', () => import('./pages/settings.tsx'), 'SettingsPage'),
    page('/konto', () => import('./pages/account.tsx'), 'AccountPage'),
    page('/status', () => import('./pages/status.tsx'), 'StatusPage'),
    page('/s/$slug', () => import('./pages/public.tsx'), 'PublicPage'),
    page('/k', () => import('./pages/door.tsx'), 'KeyPage'),
    page('/k/$code', () => import('./pages/door.tsx'), 'KeyPage'),
  ]),
  parseSearch,
  stringifySearch,
  defaultPreload: 'intent',
  defaultErrorComponent: Broken,
  defaultPendingMs: 300,
  scrollRestoration: true,
})
