import type { ReactNode } from 'react'
import { t } from '../lib/i18n.ts'
import { Button, CopyButton } from '../ui/controls.tsx'
import { Dialog } from '../ui/overlay.tsx'

export function SecretDialog({
  title,
  secret,
  onClose,
  children,
}: {
  title: string
  secret: string | null
  onClose: () => void
  children: ReactNode
}) {
  return (
    <Dialog open={secret !== null} onClose={onClose} title={title}>
      <p className="text-sm text-soft">{children}</p>
      <div className="my-5 flex items-center gap-2 rounded-md border border-edge py-1.5 pr-1.5 pl-3">
        <span className="min-w-0 flex-1 font-mono text-xs break-all">{secret}</span>
        <CopyButton text={secret ?? ''} />
      </div>
      <p className="text-sm text-wait">{t`Er steht nur jetzt hier. Kopier ihn, bevor du dieses Fenster schließt.`}</p>
      <div className="mt-6 flex justify-end">
        <Button look="solid" onClick={onClose}>
          {t`Ich habe ihn kopiert`}
        </Button>
      </div>
    </Dialog>
  )
}
