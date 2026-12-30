import { Fingerprint } from 'lucide-react'
import { useState, type SubmitEvent } from 'react'
import type { Bond, Passkey, Session } from '@shared/types.ts'
import { send, useApi, useSend } from '../lib/api.ts'
import { useBrand } from '../lib/brand.ts'
import { ago, date } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { canPasskeys, makePasskey } from '../lib/passkeys.ts'
import { Button, Field, Input } from '../ui/controls.tsx'
import { Empty, Loaded, Section, Setting } from '../ui/layout.tsx'
import { complain, Confirm, Dialog, notify } from '../ui/overlay.tsx'
import { setOff } from './entries.tsx'

export function PasskeyPart() {
  const passkeys = useApi<Passkey[]>('account/passkeys')
  const [able] = useState(canPasskeys)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const brand = useBrand()
  const add = useSend(() => makePasskey(name || t`Passkey`, brand.name), ['account/passkeys'])
  const remove = useSend((id: string) => send('DELETE', `account/passkeys/${id}`), ['account/passkeys'])
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    add.mutate(undefined, {
      onSuccess: () => {
        setAdding(false)
        setName('')
        notify(t`Passkey hinzugefügt`)
      },
      onError: complain,
    })
  }
  return (
    <Section
      title={t`Passkeys`}
      actions={
        able && (
          <Button icon={<Fingerprint size={14} />} onClick={() => setAdding(true)}>
            {t`Passkey hinzufügen`}
          </Button>
        )
      }
    >
      <Loaded query={passkeys}>
        {(rows) =>
          rows.length > 0 ? (
            <div>
              {rows.map((row) => (
                <Setting
                  key={row.id}
                  title={row.name}
                  hint={row.usedAt ? t`Zuletzt benutzt ${ago(row.usedAt)}` : t`Angelegt am ${date(row.createdAt)}`}
                >
                  {() => (
                    <Confirm
                      trigger={<Button look="quiet">{t`Löschen`}</Button>}
                      title={t`${row.name} löschen?`}
                      text={t`Damit kannst du dich dann nicht mehr anmelden. Lösch ihn auch auf deinem Gerät.`}
                      action={t`Löschen`}
                      onConfirm={() => remove.mutateAsync(row.id).then(() => undefined, complain)}
                    />
                  )}
                </Setting>
              ))}
            </div>
          ) : (
            <Empty title={t`Noch kein Passkey`}>
              {able
                ? t`Damit meldest du dich mit Fingerabdruck, Gesicht oder PIN deines Geräts an, ohne Passwort und ohne Code.`
                : t`Passkeys brauchen eine Domain mit HTTPS. Über eine IP-Adresse gehen sie nicht.`}
            </Empty>
          )
        }
      </Loaded>
      <Dialog open={adding} onClose={() => setAdding(false)} title={t`Passkey hinzufügen`}>
        <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
          <Field label={t`Name`} hint={t`Zum Beispiel das Gerät. Danach fragt dein Browser nach Fingerabdruck, Gesicht oder PIN.`}>
            {(id) => (
              <Input id={id} value={name} maxLength={60} placeholder={t`Mein Laptop`} onChange={(event) => setName(event.target.value)} />
            )}
          </Field>
          <div className="flex justify-end">
            <Button type="submit" look="solid" busy={add.isPending}>
              {t`Weiter`}
            </Button>
          </div>
        </form>
      </Dialog>
    </Section>
  )
}

export function BondPart() {
  const entries = useApi<Session>('session').data?.entries ?? []
  const bonds = useApi<Bond[]>('account/bonds', {}, entries.length > 0)
  const bind = useSend((kind: string) => setOff(`account/bonds/${kind}`), [])
  const free = useSend((kind: string) => send('DELETE', `account/bonds/${kind}`), ['account/bonds'])
  if (entries.length === 0) return null
  return (
    <Section title={t`Verbundene Konten`}>
      <Loaded query={bonds}>
        {(rows) => (
          <div>
            {entries.map(({ kind, title }) => {
              const bond = rows.find(({ entry }) => entry === kind)
              return (
                <Setting key={kind} title={title} hint={bond ? t`Verbunden als ${bond.name}` : t`Damit meldest du dich ohne Passwort an.`}>
                  {() =>
                    bond ? (
                      <Button look="quiet" busy={free.isPending} onClick={() => free.mutate(kind, { onError: complain })}>
                        {t`Trennen`}
                      </Button>
                    ) : (
                      <Button busy={bind.isPending} onClick={() => bind.mutate(kind, { onError: complain })}>
                        {t`Verbinden`}
                      </Button>
                    )
                  }
                </Setting>
              )
            })}
          </div>
        )}
      </Loaded>
    </Section>
  )
}
