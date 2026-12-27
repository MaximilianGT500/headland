import { Plus } from 'lucide-react'
import { useState } from 'react'
import type { AdminOverview } from '@shared/types.ts'
import { MachineTable, NodeForm, SetUpDialog, useMachines, type SetUp } from '../app/machines.tsx'
import { useNodes } from '../app/nodes.ts'
import { Only } from '../app/session.tsx'
import { useApi } from '../lib/api.ts'
import { t } from '../lib/i18n.ts'
import { Button } from '../ui/controls.tsx'
import { Loaded, Page, Section } from '../ui/layout.tsx'
import { Dialog } from '../ui/overlay.tsx'

function Nodes() {
  const machines = useMachines()
  const nodes = useNodes()
  const overview = useApi<AdminOverview>('admin')
  const [adding, setAdding] = useState(false)
  const [setUp, setSetUp] = useState<SetUp | null>(null)
  return (
    <Page
      title={t`Nodes`}
      actions={
        <Button look="solid" icon={<Plus size={14} />} onClick={() => setAdding(true)}>
          {t`Node hinzufügen`}
        </Button>
      }
    >
      <Loaded query={machines}>
        {(rows) => (
          <>
            <Section first>
              <MachineTable rows={rows} days={overview.data?.days} />
            </Section>
            <p className="max-w-prose pt-5 text-sm text-soft">
              {t`Ein Node ist ein weiterer Rechner mit Docker. Seine Server verwaltest du hier wie die eigenen, sie laufen aber dort weiter, auch wenn der Hauptrechner aus ist.`}
            </p>
          </>
        )}
      </Loaded>
      <Dialog open={adding} onClose={() => setAdding(false)} title={t`Node hinzufügen`}>
        {adding && (
          <NodeForm
            node={null}
            onDone={(made) => {
              setAdding(false)
              setSetUp(made)
            }}
          />
        )}
      </Dialog>
      <SetUpDialog setUp={setUp} nodes={nodes.data ?? []} onClose={() => setSetUp(null)} />
    </Page>
  )
}

export const NodesPage = () => (
  <Only right="nodes" title={t`Nodes`}>
    <Nodes />
  </Only>
)
