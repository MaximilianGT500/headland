import { useState, type SubmitEvent } from 'react'
import type { PanelSettings, SecondRule, Sftp } from '@shared/types.ts'
import { LANGUAGE_OPTIONS } from '../app/language.tsx'
import { Only, useMe } from '../app/session.tsx'
import { useSftpSwitch } from '../app/sftp.tsx'
import { usePictures } from '../app/things.tsx'
import { fieldsOf, send, useApi, useSend } from '../lib/api.ts'
import { say, t } from '../lib/i18n.ts'
import { Button, CopyButton, Input, SecretInput, Select, Switch } from '../ui/controls.tsx'
import { Loaded, Page, Section, Setting } from '../ui/layout.tsx'
import { complain, complainOutsideFields, notify } from '../ui/overlay.tsx'

function Outside({ sftp }: { sftp: Sftp }) {
  const turn = useSftpSwitch()
  return (
    <Section title={t`Nach außen`}>
      <Setting
        title="SFTP"
        hint={t`Dateien mit FileZilla, WinSCP oder einem Editor öffnen, auf Port ${String(sftp.port)}. Jede Person sieht nur die Server, die sie verwalten darf.`}
        error={say(sftp.problem) || undefined}
      >
        {(id) => <Switch id={id} label="SFTP" checked={sftp.on} onChange={(on) => turn.mutate(on, { onError: complain })} />}
      </Setting>
      <Setting title={t`Statusseite`} hint={t`Zeigt ohne Anmeldung die Server, bei denen du das eingeschaltet hast.`}>
        {() => <Address path="/status" open />}
      </Setting>
      <Setting title="Prometheus" hint={t`Braucht einen API-Schlüssel mit dem Recht Verwalten für alle Server.`}>
        {() => <Address path="/api/metrics" />}
      </Setting>
    </Section>
  )
}

function Address({ path, open = false }: { path: string; open?: boolean }) {
  const address = `${location.origin}${path}`
  return (
    <span className="flex items-center justify-end gap-1 text-sm">
      {open ? (
        <a href={path} target="_blank" rel="noreferrer" className="underline underline-offset-4">
          {path}
        </a>
      ) : (
        <span className="font-mono text-xs">{path}</span>
      )}
      <CopyButton text={address} />
    </span>
  )
}

function Pictures() {
  const pictures = usePictures()
  const turn = useSend((on: boolean) => send('PUT', 'pictures', { on }), ['pictures'])
  if (!pictures) return null
  const { busy, on, problem, version } = pictures
  return (
    <Section title={t`Bilder aus Minecraft`}>
      <Setting
        title={t`Echte Bilder der Gegenstände`}
        hint={
          <>
            {t`Headland lädt dafür einmal das Spiel von Mojang und zeichnet die Bilder daraus auf diesem Rechner, zum Beispiel für Inventare und Kits.`}{' '}
            {on && (busy ? t`Wird gerade geholt.` : version ? t`Zurzeit aus Version ${version}.` : t`Bis dahin stehen dort nur die Namen.`)}
          </>
        }
        error={(on && !busy && say(problem)) || undefined}
      >
        {(id) => (
          <Switch
            id={id}
            label={t`Echte Bilder der Gegenstände`}
            checked={on}
            onChange={(next) => turn.mutate(next, { onError: complain })}
          />
        )}
      </Setting>
    </Section>
  )
}

const SECOND: { value: SecondRule; label: string }[] = [
  { value: 'none', label: t`Freiwillig` },
  { value: 'staff', label: t`Pflicht in der Verwaltung` },
  { value: 'all', label: t`Pflicht für alle` },
]

function GeneralForm({ settings }: { settings: PanelSettings }) {
  const [address, setAddress] = useState(settings.address)
  const [language, setLanguage] = useState(settings.language)
  const [second, setSecond] = useState(settings.second)
  const [news, setNews] = useState(settings.news)
  const [key, setKey] = useState<string | null>(null)
  const me = useMe()
  const save = useSend(
    () => send('PUT', 'settings', { address, language, second, news, ...(key === null ? {} : { curseforge: key }) }),
    ['settings', 'host', 'market', 'admin'],
  )
  const problems = fieldsOf(save.error)
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    save.mutate(undefined, {
      onSuccess: () => {
        setKey(null)
        notify(t`Einstellungen gespeichert`)
      },
      onError: complainOutsideFields,
    })
  }
  return (
    <form onSubmit={submit} noValidate>
      <Section first>
        <Setting
          wide
          title={t`Adresse für Spieler`}
          hint={t`Eine Domain oder IP-Adresse. Headland zeigt sie zum Kopieren an, weiterleiten musst du sie selbst.`}
          error={problems.address}
        >
          {(id) => (
            <Input
              id={id}
              value={address}
              placeholder="mc.example.com"
              aria-invalid={Boolean(problems.address)}
              onChange={(event) => setAddress(event.target.value)}
            />
          )}
        </Setting>
        <Setting
          title={t`Sprache der Server`}
          hint={t`Darin schreibt Headland in die Konsole, an deine Spieler und in Benachrichtigungen.`}
        >
          {(id) => (
            <Select
              id={id}
              label={t`Sprache der Server`}
              value={language}
              options={LANGUAGE_OPTIONS}
              onChange={setLanguage}
              className="h-9"
            />
          )}
        </Setting>
        <Setting
          wide
          title={t`API-Schlüssel von CurseForge`}
          hint={t`Ohne ihn sucht Headland nur bei Modrinth. Du bekommst ihn in der Konsole von CurseForge for Studios.`}
          error={problems.curseforge}
        >
          {(id) => (
            <div>
              <SecretInput id={id} stored={settings.curseforge} value={key ?? ''} onChange={(event) => setKey(event.target.value)} />
            </div>
          )}
        </Setting>
        <Setting
          title={t`Zweiter Faktor`}
          hint={
            me.twoFactor
              ? t`Wer ihn braucht und noch nicht hat, richtet ihn bei der nächsten Anmeldung ein.`
              : t`Richte ihn zuerst für dich selbst ein, unter Konto. Danach kannst du ihn verlangen.`
          }
          error={problems.second}
        >
          {(id) => <Select id={id} label={t`Zweiter Faktor`} value={second} options={SECOND} onChange={setSecond} className="h-9" />}
        </Setting>
        <Setting
          title={t`Nach neuen Versionen sehen`}
          hint={t`Fragt zweimal am Tag bei GitHub, Modrinth und CurseForge nach und meldet sich in der Glocke, wenn es Neues von Headland, deinen Mods oder Plugins gibt. Installiert wird nichts von selbst.`}
        >
          {(id) => <Switch id={id} label={t`Nach neuen Versionen sehen`} checked={news} onChange={setNews} />}
        </Setting>
        <div className="flex justify-end pt-5">
          <Button type="submit" look="solid" busy={save.isPending}>
            {t`Speichern`}
          </Button>
        </div>
      </Section>
    </form>
  )
}

function Settings() {
  const settings = useApi<PanelSettings>('settings')
  return (
    <Page title={t`Einstellungen`}>
      <Loaded query={settings}>
        {(data) => (
          <>
            <GeneralForm settings={data} />
            <Pictures />
            <Outside sftp={data.sftp} />
          </>
        )}
      </Loaded>
    </Page>
  )
}

export const SettingsPage = () => (
  <Only right="settings" title={t`Einstellungen`}>
    <Settings />
  </Only>
)
