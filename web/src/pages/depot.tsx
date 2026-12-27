import { DepotView } from '../app/depot.tsx'
import { Only } from '../app/session.tsx'
import { t } from '../lib/i18n.ts'
import { Page } from '../ui/layout.tsx'

export const DepotPage = () => (
  <Only right="settings" title={t`Fernsicherung`}>
    <Page title={t`Fernsicherung`}>
      <DepotView />
    </Page>
  </Only>
)
