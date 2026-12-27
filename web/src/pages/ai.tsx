import { Plus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { AI_INFO, AI_KINDS, type AiAudience, type AiKind, type AiModel, type AiService, type AiSettings } from '@shared/ai.ts'
import { nameOf } from '../app/ai.tsx'
import { Only } from '../app/session.tsx'
import { ColumnChart } from '../charts/columns.tsx'
import { TONES } from '../charts/tones.ts'
import { fieldsOf, send, useApi, useSend } from '../lib/api.ts'
import { count, dateShort, plural } from '../lib/format.ts'
import { say, speech, t } from '../lib/i18n.ts'
import { Button, Choice, Field, Input, SecretInput, Select } from '../ui/controls.tsx'
import { Combo } from '../ui/combo.tsx'
import { Empty, Loaded, Page, SaveBar, Section, Setting } from '../ui/layout.tsx'
import { StatusMark } from '../ui/marks.tsx'
import { complain, complainOutsideFields, Confirm, Dialog, notify } from '../ui/overlay.tsx'

const AUDIENCES: { value: AiAudience; label: string }[] = [
  { value: 'console', label: t`Alle mit Zugriff auf die Konsole` },
  { value: 'staff', label: t`Nur die Verwaltung` },
]
const KINDS = AI_KINDS.map((kind) => ({ value: kind, label: say(AI_INFO[kind].title), hint: say(AI_INFO[kind].maker) }))

interface Draft {
  id: string | null
  kind: AiKind
  title: string
  url: string
  key: string
  model: AiModel | null
}
interface Found {
  models: AiModel[]
  favourite: string
}

const draftOf = (service: AiService | null): Draft =>
  service
    ? { id: service.id, kind: service.kind, title: service.title, url: service.url, key: '', model: service.model }
    : { id: null, kind: 'anthropic', title: '', url: '', key: '', model: null }

function ServiceForm({ service, onDone }: { service: AiService | null; onDone: () => void }) {
  const [draft, setDraft] = useState(() => draftOf(service))
  const [found, setFound] = useState<Found | null>(null)
  const { keys, keyless, own, url: usual } = AI_INFO[draft.kind]
  const change = (patch: Partial<Draft>) => {
    setDraft((before) => ({ ...before, ...patch }))
    if (patch.kind || patch.url !== undefined || patch.key !== undefined) setFound(null)
  }
  const { model, ...place } = draft
  const look = useSend(() => send<Found>('POST', 'settings/ai/models', place), [])
  const save = useSend(() => send<{ id: string }>('PUT', 'settings/ai/services', { ...place, model }), ['settings', 'servers', 'admin'])
  const problems = { ...fieldsOf(look.error), ...fieldsOf(save.error) }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (found)
      return save.mutate(undefined, {
        onSuccess: () => {
          onDone()
          notify(t`KI verbunden`, model?.title)
        },
        onError: complainOutsideFields,
      })
    look.mutate(undefined, {
      onSuccess: (answer) => {
        setFound(answer)
        const known = answer.models.find(({ id }) => id === model?.id)
        setDraft((before) => ({ ...before, model: known ?? answer.models.find(({ id }) => id === answer.favourite)! }))
      },
      onError: complainOutsideFields,
    })
  }
  return (
    <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
      {!service && (
        <Field label={t`Anbieter`}>
          {(id) => (
            <Select
              id={id}
              label={t`Anbieter`}
              value={draft.kind}
              options={KINDS}
              onChange={(kind) => {
                setDraft({ ...draftOf(null), kind })
                setFound(null)
              }}
              className="h-9 w-full"
            />
          )}
        </Field>
      )}
      {own && (
        <Field
          label={t`Adresse`}
          error={problems.url}
          hint={
            draft.kind === 'ollama'
              ? t`Läuft Ollama auf demselben Rechner, passt die Adresse schon. Unter Linux braucht es dafür die Einstellung OLLAMA_HOST=172.17.0.1, sonst antwortet es Docker nicht.`
              : t`Bis vor /chat/completions, zum Beispiel von LM Studio, vLLM oder einem anderen Anbieter.`
          }
        >
          {(id) => (
            <Input
              id={id}
              value={draft.url}
              aria-invalid={Boolean(problems.url)}
              placeholder={usual || 'https://ki.example.com/v1'}
              onChange={(event) => change({ url: event.target.value.trim() })}
            />
          )}
        </Field>
      )}
      <Field
        label={keyless ? t`Schlüssel, falls nötig` : t`Schlüssel`}
        error={problems.key}
        hint={
          keys && (
            <a href={keys} target="_blank" rel="noreferrer" className="text-soft underline underline-offset-4 hover:text-ink">
              {t`Schlüssel bei ${say(AI_INFO[draft.kind].title)} anlegen`}
            </a>
          )
        }
      >
        {(id) => (
          <SecretInput
            id={id}
            stored={Boolean(service?.hint)}
            value={draft.key}
            aria-invalid={Boolean(problems.key)}
            onChange={(event) => change({ key: event.target.value })}
          />
        )}
      </Field>
      {draft.kind === 'custom' && (
        <Field label={t`Name`} hint={t`So heißt die KI in der Konsole.`}>
          {(id) => <Input id={id} value={draft.title} maxLength={40} onChange={(event) => change({ title: event.target.value })} />}
        </Field>
      )}
      {found && (
        <Field
          label={t`Modell`}
          hint={plural(found.models.length, t`Modell steht mit diesem Schlüssel bereit.`, t`Modelle stehen mit diesem Schlüssel bereit.`)}
        >
          {(id) => (
            <Combo
              id={id}
              value={model?.id ?? ''}
              options={found.models.map(({ id: value, title }) => ({ value, label: title, ...(title === value ? {} : { hint: value }) }))}
              onChange={(chosen) => change({ model: found.models.find(({ id: known }) => known === chosen)! })}
            />
          )}
        </Field>
      )}
      <div className="flex justify-end">
        <Button type="submit" look="solid" busy={look.isPending || save.isPending}>
          {found ? t`Speichern` : t`Prüfen und Modelle laden`}
        </Button>
      </div>
    </form>
  )
}

function Services({ services, onEdit }: { services: AiService[]; onEdit: (service: AiService | null) => void }) {
  const lead = useSend((id: string) => send('POST', `settings/ai/services/${id}/first`), ['settings', 'servers'])
  const remove = useSend((id: string) => send('DELETE', `settings/ai/services/${id}`), ['settings', 'servers', 'admin'])
  if (services.length === 0)
    return (
      <Empty
        title={t`Noch keine KI verbunden`}
        action={<Button onClick={() => onEdit(null)}>{t`KI verbinden`}</Button>}
      >{t`Du brauchst einen Schlüssel von Claude, OpenAI, Gemini, Mistral oder einem anderen Anbieter. Mit Ollama geht es auch ganz auf deinem eigenen Rechner.`}</Empty>
    )
  return (
    <ul>
      {services.map((service, index) => {
        const { id, title, model, hint, problem, kind, url } = service
        return (
          <li key={id} className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line py-4 text-sm last:border-b-0">
            <span className="min-w-0 flex-1 basis-64">
              <span className="block font-medium">
                {title} <span className="font-normal text-soft">{nameOf(title, model.title).rest}</span>
              </span>
              <span className="block truncate text-xs text-faint">
                {[AI_INFO[kind].own ? url : say(AI_INFO[kind].maker), hint && t`Schlüssel endet auf ${hint}`].filter(Boolean).join(', ')}
              </span>
              {problem && <span className="mt-1 block text-xs text-fail">{say(problem)}</span>}
            </span>
            <StatusMark
              tone={problem ? 'fail' : index === 0 ? 'ok' : 'off'}
              title={problem ? t`Antwortet nicht` : index === 0 ? t`Antwortet in der Konsole` : t`Springt ein, wenn die erste ausfällt`}
              className="whitespace-normal"
            />
            <span className="flex gap-1">
              {index > 0 && (
                <Button
                  look="quiet"
                  busy={lead.isPending && lead.variables === id}
                  onClick={() => lead.mutate(id, { onError: complain })}
                >{t`Zuerst fragen`}</Button>
              )}
              <Button look="quiet" onClick={() => onEdit(service)}>{t`Bearbeiten`}</Button>
              <Confirm
                trigger={<Button look="quiet">{t`Entfernen`}</Button>}
                title={t`${title} entfernen?`}
                text={t`Der Schlüssel wird hier gelöscht. Beim Anbieter bleibt er gültig, bis du ihn dort löschst.`}
                action={t`Entfernen`}
                onConfirm={() => remove.mutateAsync(id).then(() => undefined, complain)}
              />
            </span>
          </li>
        )
      })}
    </ul>
  )
}

function Rules({ settings }: { settings: AiSettings }) {
  const [audience, setAudience] = useState(settings.audience)
  const [limit, setLimit] = useState(String(settings.limit))
  const save = useSend(() => send('PUT', 'settings/ai', { audience, limit }), ['settings', 'servers'])
  const problems = fieldsOf(save.error)
  return (
    <Section title={t`Wer fragen darf`}>
      <Setting
        title={t`Zugang`}
        hint={t`Vorschläge übernimmt nur, wer das auch von Hand dürfte, zum Beispiel mit dem Recht für Dateien.`}
        wide
      >
        {() => <Choice label={t`Zugang`} value={audience} options={AUDIENCES} onChange={setAudience} />}
      </Setting>
      <Setting title={t`Fragen je Person am Tag`} hint={t`0 heißt ohne Grenze. So behältst du die Kosten im Griff.`} error={problems.limit}>
        {(id) => (
          <Input
            id={id}
            inputMode="numeric"
            value={limit}
            aria-invalid={Boolean(problems.limit)}
            onChange={(event) => setLimit(event.target.value.replace(/\D/g, ''))}
            className="num w-24 text-right"
          />
        )}
      </Setting>
      <SaveBar
        open={audience !== settings.audience || limit !== String(settings.limit)}
        busy={save.isPending}
        onReset={() => {
          setAudience(settings.audience)
          setLimit(String(settings.limit))
        }}
        onSave={() => save.mutate(undefined, { onSuccess: () => notify(t`Einstellungen gespeichert`), onError: complainOutsideFields })}
      />
    </Section>
  )
}

function Spent({ days }: { days: AiSettings['days'] }) {
  const sum = (key: 'asks' | 'input' | 'output') => days.reduce((total, day) => total + day[key], 0)
  return (
    <Section
      title={t`Verbrauch`}
      note={t`Letzte 30 Tage: ${plural(sum('asks'), t`Frage`, t`Fragen`)}, ${speech.short(sum('input'))} Tokens gelesen, ${speech.short(sum('output'))} geschrieben`}
    >
      <ColumnChart
        label={t`Fragen je Tag`}
        rows={days}
        title={({ day }) => dateShort(day)}
        series={[{ key: 'asks', label: t`Fragen¦mehrere`, color: TONES.bright }]}
        height={180}
        sum={false}
      />
      <p className="mt-4 max-w-prose text-xs text-faint">{t`Was das kostet, steht bei deinem Anbieter. Headland kennt die Preise nicht.`}</p>
    </Section>
  )
}

function Ai() {
  const settings = useApi<AiSettings>('settings/ai')
  const [form, setForm] = useState<{ service: AiService | null } | null>(null)
  return (
    <Page
      title={t`KI`}
      intro={t`Sie liest in der Konsole mit, erklärt Fehler und schlägt vor, wie du sie behebst. Übernommen wird nur, was jemand bestätigt.`}
      actions={
        <Button look="solid" icon={<Plus size={14} />} onClick={() => setForm({ service: null })}>
          {t`KI verbinden`}
        </Button>
      }
    >
      <Loaded query={settings}>
        {(data) => (
          <>
            <Section>
              <Services services={data.services} onEdit={(service) => setForm({ service })} />
            </Section>
            <Rules key={`${data.audience} ${data.limit}`} settings={data} />
            {data.days.some(({ asks }) => asks > 0) && <Spent days={data.days} />}
            <Section title={t`Was der Anbieter zu sehen bekommt`}>
              <div className="grid max-w-prose gap-3 text-sm text-soft">
                <p>{t`Die Frage, das Protokoll seit dem letzten Start, die Liste der Mods und Plugins und die Dateien, die die KI zum Nachsehen öffnet. Im Gespräch steht, welche das waren.`}</p>
                <p>{t`Vorher nimmt Headland den Chat heraus und ersetzt Spielernamen, IP-Adressen, E-Mail-Adressen, Passwörter und Schlüssel. In freiem Text kann trotzdem etwas stehen bleiben, das nur ein Mensch als privat erkennt.`}</p>
                <p>{t`Gespräche bleiben zwölf Stunden im Arbeitsspeicher und kommen nicht in die Datenbank.`}</p>
              </div>
            </Section>
            <Dialog open={form !== null} onClose={() => setForm(null)} title={form?.service?.title ?? t`KI verbinden`}>
              {form && <ServiceForm service={form.service} onDone={() => setForm(null)} />}
            </Dialog>
          </>
        )}
      </Loaded>
    </Page>
  )
}

export const AiPage = () => (
  <Only right="settings" title={t`KI`}>
    <Ai />
  </Only>
)
