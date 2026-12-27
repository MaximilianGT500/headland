import { Fingerprint } from 'lucide-react'
import { useState } from 'react'
import type { Entry, EntryKind } from '@shared/types.ts'
import { queries, send, useSend } from '../lib/api.ts'
import { t } from '../lib/i18n.ts'
import { canPasskeys, enterWithPasskey, NoPasskey } from '../lib/passkeys.ts'
import { Button } from '../ui/controls.tsx'

export const ENTRY_TITLE: Record<EntryKind, string> = {
  discord: 'Discord',
  github: 'GitHub',
  google: 'Google',
  oidc: 'OpenID Connect',
}

export const setOff = (path: string) => send<{ to: string }>('POST', path).then(({ to }) => location.assign(to))

export function OtherWays({ entries, preview = false }: { entries: Entry[]; preview?: boolean }) {
  const [able] = useState(canPasskeys)
  const passkey = useSend(enterWithPasskey, [])
  const go = useSend((kind: EntryKind) => setOff(`session/with/${kind}`), [])
  if (entries.length === 0 && !able) return null
  const error = passkey.error ?? go.error
  return (
    <div className="mt-6 grid gap-2.5 border-t border-line pt-6" inert={preview}>
      {entries.map(({ kind, title }) => (
        <Button key={kind} className="h-9" busy={go.isPending && go.variables === kind} onClick={() => go.mutate(kind)}>
          {t`Mit ${title} anmelden`}
        </Button>
      ))}
      {able && (
        <Button
          className="h-9"
          icon={<Fingerprint size={15} />}
          busy={passkey.isPending}
          onClick={() => passkey.mutate(undefined, { onSuccess: () => void queries.invalidateQueries({ queryKey: ['session'] }) })}
        >
          {t`Mit Passkey anmelden`}
        </Button>
      )}
      {error && (
        <p role="alert" className={error instanceof NoPasskey ? 'text-sm text-soft' : 'text-sm text-fail'}>
          {error.message}
        </p>
      )}
    </div>
  )
}
