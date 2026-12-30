import { BellRing, MoreHorizontal } from 'lucide-react'
import { useEffect, useState, type SubmitEvent } from 'react'
import type { NotifyEvent, PushDevice } from '@shared/types.ts'
import { send, useApi, useSend } from '../lib/api.ts'
import { plural } from '../lib/format.ts'
import { rich, t } from '../lib/i18n.ts'
import { changeDevice, ownDevice, type PushWish, reachOf, turnOff, turnOn } from '../lib/push.ts'
import { NOTICE } from '../lib/words.ts'
import { Button, Select, Switch } from '../ui/controls.tsx'
import { Empty, Loaded, Section, Setting } from '../ui/layout.tsx'
import { complain, Dialog, Menu, notify } from '../ui/overlay.tsx'
import { deviceOf } from './logins.tsx'
import { EventPicks, ServerPicks } from './picks.tsx'

const USUAL: NotifyEvent[] = ['crash', 'resources', 'node', 'request', 'knock', 'date']
const NIGHT = { from: 22, to: 7 }
const HOURS = Array.from({ length: 24 }, (_, hour) => ({ value: String(hour), label: t`${hour} Uhr` }))
const HINT = {
  ready: t`Dann meldet sich Headland auch, wenn der Browser zu ist: bei Abstürzen, Anfragen und Terminen.`,
  insecure: t`Das braucht eine Domain mit HTTPS. Über eine IP-Adresse gehen Benachrichtigungen im Browser nicht.`,
  phone: t`Leg Headland zuerst über „Teilen“ auf den Home-Bildschirm und öffne es von dort. Dann kannst du es hier einschalten.`,
  missing: t`Dieser Browser kann keine Benachrichtigungen empfangen, wenn er zu ist.`,
}

function PushForm({ device, publicKey, onDone }: { device: PushDevice | null; publicKey: string; onDone: (own: string | null) => void }) {
  const [wish, setWish] = useState<PushWish>({
    events: device?.events ?? USUAL,
    servers: device?.servers ?? [],
    quiet: device?.quiet ?? null,
  })
  const { events, quiet, servers } = wish
  const save = useSend(async () => {
    if (device) await changeDevice(device.id, wish)
    return device ? null : (await turnOn(publicKey, wish)).id
  }, ['account/push'])
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    save.mutate(undefined, { onSuccess: onDone, onError: complain })
  }
  return (
    <form noValidate onSubmit={submit} className="grid grid-cols-1 gap-5">
      <EventPicks chosen={events} onChange={(next) => setWish({ ...wish, events: next })} />
      <ServerPicks
        chosen={servers}
        onChange={(next) => setWish({ ...wish, servers: next })}
        all={t`Ohne Auswahl gilt es für alle, die du siehst.`}
      />
      <div className="border-t border-line">
        <Setting title={t`Nachts Ruhe`} hint={t`Abstürze und Ausfälle kommen trotzdem.`}>
          {(id) => (
            <Switch
              id={id}
              label={t`Nachts Ruhe`}
              checked={quiet !== null}
              onChange={(on) => setWish({ ...wish, quiet: on ? NIGHT : null })}
            />
          )}
        </Setting>
        {quiet && (
          <div className="flex flex-wrap items-center gap-2.5 pt-3 text-sm text-soft">
            {rich(t`Von <0/> bis <1/>`, [
              <Select
                label={t`Ruhe ab`}
                value={String(quiet.from)}
                options={HOURS}
                onChange={(from) => setWish({ ...wish, quiet: { ...quiet, from: Number(from) } })}
              />,
              <Select
                label={t`Ruhe bis`}
                value={String(quiet.to)}
                options={HOURS}
                onChange={(to) => setWish({ ...wish, quiet: { ...quiet, to: Number(to) } })}
              />,
            ])}
          </div>
        )}
      </div>
      <div className="flex justify-end">
        <Button type="submit" look="solid" busy={save.isPending} disabled={events.length === 0}>
          {device ? t`Speichern` : t`Einschalten`}
        </Button>
      </div>
    </form>
  )
}

export function PushPart() {
  const push = useApi<{ key: string; devices: PushDevice[] }>('account/push')
  const [reach] = useState(reachOf)
  const [own, setOwn] = useState<string | null>(null)
  const [form, setForm] = useState<PushDevice | 'new' | null>(null)
  const test = useSend((id: string) => send('POST', `account/push/${encodeURIComponent(id)}/test`), ['account/push'])
  const remove = useSend(turnOff, ['account/push'])
  useEffect(() => void ownDevice().then(setOwn, () => undefined), [])
  const here = push.data?.devices.some(({ id }) => id === own) ?? false
  return (
    <Section
      title={t`Benachrichtigungen auf deinen Geräten`}
      actions={
        reach === 'ready' &&
        push.data &&
        !here && (
          <Button icon={<BellRing size={14} />} onClick={() => setForm('new')}>
            {t`Auf diesem Gerät einschalten`}
          </Button>
        )
      }
    >
      <Loaded query={push}>
        {({ devices, key }) => (
          <>
            {devices.length === 0 ? (
              <Empty title={t`Noch kein Gerät`}>{HINT[reach]}</Empty>
            ) : (
              <div>
                {devices.map((device) => (
                  <Setting
                    key={device.id}
                    title={
                      <>
                        {deviceOf(device.agent)}
                        {device.id === own && <span className="font-normal text-faint"> {t`dieses hier`}</span>}
                      </>
                    }
                    hint={
                      <>
                        {device.events.map((event) => NOTICE[event]).join(', ')}
                        {device.servers.length > 0 && ` (${plural(device.servers.length, t`Server`, t`Server¦mehrere`)})`}
                        {device.quiet && `. ${t`Ruhe von ${device.quiet.from} bis ${device.quiet.to} Uhr`}`}
                      </>
                    }
                  >
                    {() => (
                      <Menu
                        label={t`Aktionen für ${deviceOf(device.agent)}`}
                        trigger={<Button look="quiet" icon={<MoreHorizontal size={16} />} />}
                        items={[
                          {
                            label: t`Test schicken`,
                            onPick: () =>
                              test.mutate(device.id, {
                                onSuccess: () => notify(t`Test ist unterwegs`, deviceOf(device.agent)),
                                onError: complain,
                              }),
                          },
                          { label: t`Bearbeiten`, onPick: () => setForm(device) },
                          null,
                          { label: t`Ausschalten`, danger: true, onPick: () => remove.mutate(device.id, { onError: complain }) },
                        ]}
                      />
                    )}
                  </Setting>
                ))}
              </div>
            )}
            <Dialog open={form !== null} onClose={() => setForm(null)} title={t`Wann soll sich Headland melden?`}>
              {form && (
                <PushForm
                  device={form === 'new' ? null : form}
                  publicKey={key}
                  onDone={(made) => {
                    if (made) {
                      setOwn(made)
                      notify(t`Eingeschaltet`, t`Schick dir einen Test, um es auszuprobieren.`)
                    }
                    setForm(null)
                  }}
                />
              )}
            </Dialog>
          </>
        )}
      </Loaded>
    </Section>
  )
}
