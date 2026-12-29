import { ArrowDown, ArrowUp, MoreHorizontal, Plus, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { type ServerDetail, type Step, type StepKind, type Task, type TaskEvent, type TaskInput, type Trigger } from '@shared/types.ts'
import { AnnounceFields, FRESH_CALL } from '../app/announce.tsx'
import { ServerPage } from '../app/server.tsx'
import { fieldsOf, send, useApi, useSend } from '../lib/api.ts'
import { DAYS, readPlan, sayPlan, writePlan, type Plan, type Rhythm } from '../lib/cron.ts'
import { ago, plural } from '../lib/format.ts'
import { rich, say, t } from '../lib/i18n.ts'
import { HAPPENING, HAPPENINGS, STEP, STEPS } from '../lib/words.ts'
import { Button, Checkbox, Field, Input, Select, Switch } from '../ui/controls.tsx'
import { Empty, Loaded, Section } from '../ui/layout.tsx'
import { StatusMark } from '../ui/marks.tsx'
import { complain, complainOutsideFields, Confirm, Dialog, Menu, notify } from '../ui/overlay.tsx'
import { Table, type Column } from '../ui/table.tsx'

type When = Rhythm | 'every' | 'event'

const WHENS: { value: When; label: string }[] = [
  { value: 'daily', label: t`Jeden Tag` },
  { value: 'weekly', label: t`Jede Woche` },
  { value: 'hourly', label: t`Alle paar Stunden` },
  { value: 'every', label: t`In festem Abstand` },
  { value: 'event', label: t`Wenn etwas passiert` },
  { value: 'cron', label: t`Eigener Cron-Ausdruck` },
]
const HOURS = ['1', '2', '3', '4', '6', '8', '12'].map((value) => ({
  value,
  label: value === '1' ? t`Jede Stunde` : t`Alle ${value} Stunden`,
}))
const WARNINGS = [0, 1, 5, 10, 15, 30].map((value) => ({
  value: String(value),
  label: value === 0 ? t`Ohne Vorwarnung` : t`${plural(value, t`Minute`, t`Minuten`)} vorher`,
}))

const newStep = (kind: StepKind): Step =>
  kind === 'command' || kind === 'say' || kind === 'notify'
    ? { kind, text: '' }
    : kind === 'wait'
      ? { kind, seconds: 10 }
      : kind === 'restart' || kind === 'stop'
        ? { kind, warn: 5 }
        : kind === 'announce'
          ? { kind, announce: { ...FRESH_CALL } }
          : { kind }

const EXAMPLES: { title: string; hint: string; task: TaskInput }[] = [
  {
    title: t`Jede Nacht sichern und neu starten`,
    hint: t`Um 4 Uhr, mit fünf Minuten Vorwarnung`,
    task: {
      name: t`Nachts sichern`,
      on: true,
      trigger: { kind: 'cron', cron: '0 4 * * *' },
      steps: [{ kind: 'backup' }, { kind: 'restart', warn: 5 }],
    },
  },
  {
    title: t`Alle sechs Stunden sichern`,
    hint: t`Ohne den Server zu stören`,
    task: { name: t`Backup alle 6 Stunden`, on: true, trigger: { kind: 'cron', cron: '0 */6 * * *' }, steps: [{ kind: 'backup' }] },
  },
  {
    title: t`Neue Spieler begrüßen`,
    hint: t`Sobald jemand beitritt`,
    task: {
      name: t`Begrüßung`,
      on: true,
      trigger: { kind: 'event', event: 'join', minutes: 0 },
      steps: [{ kind: 'say', text: t`Willkommen, {player}` }],
    },
  },
]

export function sayTrigger(trigger: Trigger): string {
  if (trigger.kind === 'cron') return sayPlan(trigger.cron)
  if (trigger.kind === 'every') return t`Alle ${plural(trigger.minutes, t`Minute`, t`Minuten`)}`
  const { title, minutes } = HAPPENING[trigger.event]
  return minutes ? t`${title}, ${plural(trigger.minutes, t`Minute`, t`Minuten`)} lang` : title
}

function StepRow({
  step,
  index,
  last,
  problem,
  onChange,
  onMove,
  onRemove,
}: {
  step: Step
  index: number
  last: boolean
  problem: string | undefined
  onChange: (step: Step) => void
  onMove: (by: number) => void
  onRemove: () => void
}) {
  return (
    <li className="grid gap-2.5 border-b border-line py-3">
      <div className="flex items-center gap-2">
        <span className="num w-5 text-sm text-faint">{index + 1}</span>
        <Select label={t`Schritt`} value={step.kind} options={STEPS} onChange={(kind) => onChange(newStep(kind))} />
        <span className="ml-auto flex">
          <Button look="quiet" aria-label={t`Nach oben`} disabled={index === 0} icon={<ArrowUp size={14} />} onClick={() => onMove(-1)} />
          <Button look="quiet" aria-label={t`Nach unten`} disabled={last} icon={<ArrowDown size={14} />} onClick={() => onMove(1)} />
          <Button look="quiet" aria-label={t`Schritt entfernen`} icon={<X size={14} />} onClick={onRemove} />
        </span>
      </div>
      {'text' in step && (
        <div className="pl-7">
          <Input
            aria-label={STEP[step.kind]}
            value={step.text}
            aria-invalid={Boolean(problem)}
            placeholder={step.kind === 'command' ? t`time set day` : t`Willkommen, {player}`}
            className={step.kind === 'command' ? 'font-mono' : undefined}
            onChange={(event) => onChange({ ...step, text: event.target.value })}
          />
          {problem && <p className="pt-1 text-xs text-fail">{problem}</p>}
        </div>
      )}
      {'seconds' in step && (
        <span className="flex items-center gap-2.5 pl-7 text-sm">
          <Input
            aria-label={t`Sekunden`}
            inputMode="numeric"
            value={step.seconds}
            className="num w-20 text-right"
            onChange={(event) => onChange({ ...step, seconds: Number(event.target.value.replace(/\D/g, '')) })}
          />
          {t`Sekunden`}
        </span>
      )}
      {'announce' in step && (
        <div className="pl-7">
          <AnnounceFields
            stacked
            wish={step.announce}
            problems={problem ? { 'announce.text': problem } : {}}
            onChange={(announce) => onChange({ ...step, announce })}
          />
        </div>
      )}
      {step.kind === 'update' && (
        <label className="flex items-center gap-2.5 pl-7 text-sm">
          <Checkbox
            label={t`Vorher in einer Kopie testen`}
            checked={step.careful ?? false}
            onChange={(careful) => onChange({ ...step, careful })}
          />
          {t`Vorher in einer Kopie testen`}
        </label>
      )}
      {'warn' in step && (
        <div className="pl-7">
          <Select
            label={t`Vorwarnung`}
            value={String(step.warn)}
            options={WARNINGS}
            onChange={(warn) => onChange({ ...step, warn: Number(warn) })}
          />
        </div>
      )}
    </li>
  )
}

function TaskForm({ server, start, id, onDone }: { server: ServerDetail; start: TaskInput; id: string | null; onDone: () => void }) {
  const [name, setName] = useState(start.name)
  const [when, setWhen] = useState<When>(start.trigger.kind === 'cron' ? readPlan(start.trigger.cron).rhythm : start.trigger.kind)
  const [plan, setPlan] = useState<Plan>(readPlan(start.trigger.kind === 'cron' ? start.trigger.cron : '0 4 * * *'))
  const [minutes, setMinutes] = useState(String(start.trigger.kind === 'cron' ? 30 : start.trigger.minutes || 5))
  const [event, setEvent] = useState<TaskEvent>(start.trigger.kind === 'event' ? start.trigger.event : 'join')
  const [steps, setSteps] = useState(start.steps)
  const area = `servers/${server.id}/tasks`
  const save = useSend(() => {
    const trigger: Trigger =
      when === 'every'
        ? { kind: 'every', minutes: Number(minutes) }
        : when === 'event'
          ? { kind: 'event', event, minutes: HAPPENING[event].minutes ? Number(minutes) : 0 }
          : { kind: 'cron', cron: writePlan({ ...plan, rhythm: when }) }
    const input: TaskInput = { name, on: start.on, trigger, steps }
    return id ? send<Task>('PUT', `${area}/${id}`, input) : send<Task>('POST', area, input)
  }, [area])
  const problems = fieldsOf(save.error)
  const change = (patch: Partial<Plan>) => setPlan((before) => ({ ...before, ...patch }))
  const submit = (happened: FormEvent) => {
    happened.preventDefault()
    save.mutate(undefined, {
      onSuccess: () => {
        onDone()
        notify(id ? t`Aufgabe gespeichert` : t`Aufgabe angelegt`, name)
      },
      onError: complainOutsideFields,
    })
  }
  return (
    <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
      <Field label={t`Name`} error={problems.name}>
        {(field) => (
          <Input id={field} value={name} aria-invalid={Boolean(problems.name)} onChange={(happened) => setName(happened.target.value)} />
        )}
      </Field>
      <Field
        label={t`Wann`}
        error={problems['trigger.cron'] ?? problems['trigger.minutes']}
        hint={when === 'cron' ? t`Minute, Stunde, Tag, Monat, Wochentag` : undefined}
      >
        {() => (
          <div className="flex flex-wrap gap-2">
            <Select label={t`Wann`} value={when} options={WHENS} onChange={setWhen} className="h-9" />
            {when === 'weekly' && (
              <Select
                label={t`Tag`}
                value={plan.day}
                options={DAYS.map((label, index) => ({ value: String(index), label }))}
                onChange={(day) => change({ day })}
                className="h-9"
              />
            )}
            {(when === 'daily' || when === 'weekly') && (
              <Input
                type="time"
                aria-label={t`Uhrzeit`}
                value={plan.time}
                onChange={(happened) => change({ time: happened.target.value })}
                className="num w-32"
              />
            )}
            {when === 'hourly' && (
              <Select label={t`Abstand`} value={plan.hours} options={HOURS} onChange={(hours) => change({ hours })} className="h-9" />
            )}
            {when === 'cron' && (
              <Input
                aria-label={t`Cron-Ausdruck`}
                value={plan.cron}
                onChange={(happened) => change({ cron: happened.target.value })}
                className="w-44 font-mono"
              />
            )}
            {when === 'event' && <Select label={t`Ereignis`} value={event} options={HAPPENINGS} onChange={setEvent} className="h-9" />}
            {(when === 'every' || (when === 'event' && HAPPENING[event].minutes)) && (
              <span className="flex items-center gap-2.5 text-sm">
                <Input
                  aria-label={t`Minuten`}
                  inputMode="numeric"
                  value={minutes}
                  onChange={(happened) => setMinutes(happened.target.value.replace(/\D/g, ''))}
                  className="num w-20 text-right"
                />
                {t`Minuten`}
              </span>
            )}
          </div>
        )}
      </Field>
      <div>
        <div className="flex items-baseline justify-between gap-4 text-sm">
          <span className="font-medium">{t`Schritte`}</span>
          {problems.steps && <span className="text-xs text-fail">{problems.steps}</span>}
        </div>
        <ol className="mt-1.5 border-t border-line">
          {steps.map((step, index) => (
            <StepRow
              key={index}
              step={step}
              index={index}
              last={index === steps.length - 1}
              problem={problems[`steps.${index}.text`] ?? problems[`steps.${index}.announce.text`]}
              onChange={(next) => setSteps(steps.with(index, next))}
              onMove={(by) => setSteps(steps.with(index, steps[index + by]!).with(index + by, step))}
              onRemove={() => setSteps(steps.toSpliced(index, 1))}
            />
          ))}
        </ol>
        <Button className="mt-3" icon={<Plus size={14} />} onClick={() => setSteps([...steps, newStep('command')])}>
          {t`Schritt hinzufügen`}
        </Button>
        <p className="pt-3 text-xs text-faint">
          {rich(t`In Texten stehen <0/>, <1/> und <2/> für Name, Anzahl und Server.`, ['{player}', '{players}', '{server}'])}
        </p>
      </div>
      <div className="flex justify-end">
        <Button type="submit" look="solid" busy={save.isPending}>
          {id ? t`Speichern` : t`Aufgabe anlegen`}
        </Button>
      </div>
    </form>
  )
}

export function TasksPage() {
  const [form, setForm] = useState<{ id: string | null; start: TaskInput } | null>(null)
  const empty: TaskInput = { name: '', on: true, trigger: { kind: 'cron', cron: '0 4 * * *' }, steps: [{ kind: 'backup' }] }
  return (
    <ServerPage
      area="tasks"
      title={t`Aufgaben`}
      actions={() => (
        <Button look="solid" icon={<Plus size={14} />} onClick={() => setForm({ id: null, start: empty })}>
          {t`Aufgabe anlegen`}
        </Button>
      )}
    >
      {(server) => (
        <>
          <TaskList server={server} onEdit={setForm} />
          <Dialog
            open={form !== null}
            onClose={() => setForm(null)}
            title={form?.id ? t`Aufgabe bearbeiten` : t`Aufgabe anlegen`}
            width="max-w-xl"
          >
            {form && <TaskForm server={server} start={form.start} id={form.id} onDone={() => setForm(null)} />}
          </Dialog>
        </>
      )}
    </ServerPage>
  )
}

function TaskList({ server, onEdit }: { server: ServerDetail; onEdit: (form: { id: string | null; start: TaskInput }) => void }) {
  const area = `servers/${server.id}/tasks`
  const tasks = useApi<Task[]>(area)
  const [doomed, setDoomed] = useState<Task | null>(null)
  const change = useSend(({ id, ...input }: TaskInput & { id: string }) => send('PUT', `${area}/${id}`, input), [area])
  const run = useSend((id: string) => send('POST', `${area}/${id}/run`), [area])
  const remove = useSend((id: string) => send('DELETE', `${area}/${id}`), [area])
  const inputOf = ({ name, on, trigger, steps }: Task): TaskInput => ({ name, on, trigger, steps })
  const columns: Column<Task>[] = [
    {
      key: 'name',
      title: t`Name`,
      render: (row) => (
        <span className="grid">
          <span className="font-medium">{row.name}</span>
          <span className="text-xs text-faint">{row.steps.map((step) => STEP[step.kind]).join(' › ')}</span>
        </span>
      ),
    },
    { key: 'when', title: t`Wann`, render: (row) => sayTrigger(row.trigger), cell: 'text-soft', className: '@max-[40rem]:hidden' },
    {
      key: 'next',
      title: t`Als Nächstes`,
      render: (row) => (row.nextAt ? ago(row.nextAt) : '–'),
      cell: 'text-soft',
      className: '@max-[52rem]:hidden',
    },
    {
      key: 'ran',
      title: t`Zuletzt`,
      render: (row) =>
        row.ranAt ? (
          <StatusMark tone={row.result ? 'fail' : 'ok'} title={say(row.result) || ago(row.ranAt)} className="whitespace-normal" />
        ) : (
          <span className="text-soft">{t`Noch nie`}</span>
        ),
      className: '@max-[60rem]:hidden',
    },
    {
      key: 'on',
      title: t`An`,
      align: 'right',
      cell: 'w-14',
      render: (row) => (
        <Switch
          label={t`${row.name} an`}
          checked={row.on}
          onChange={(on) => change.mutate({ ...inputOf(row), id: row.id, on }, { onError: complain })}
        />
      ),
    },
    {
      key: 'menu',
      title: '',
      align: 'right',
      cell: 'w-10',
      render: (row) => (
        <Menu
          label={t`Aktionen für ${row.name}`}
          trigger={<Button look="quiet" icon={<MoreHorizontal size={16} />} />}
          items={[
            {
              label: t`Jetzt ausführen`,
              onPick: () => run.mutate(row.id, { onSuccess: () => notify(t`Aufgabe läuft`, row.name), onError: complain }),
            },
            { label: t`Bearbeiten`, onPick: () => onEdit({ id: row.id, start: inputOf(row) }) },
            null,
            { label: t`Löschen`, danger: true, onPick: () => setDoomed(row) },
          ]}
        />
      ),
    },
  ]
  return (
    <Loaded query={tasks}>
      {(rows) => (
        <>
          {rows.length > 0 ? (
            <Table
              label={t`Aufgaben`}
              rows={rows}
              columns={columns}
              id={(row) => row.id}
              onOpen={(row) => onEdit({ id: row.id, start: inputOf(row) })}
            />
          ) : (
            <Empty title={t`Noch keine Aufgaben`}>
              {t`Aufgaben laufen nach der Uhr oder wenn etwas passiert. Fang mit einem Vorschlag an, oder leg eine eigene an.`}
            </Empty>
          )}
          <Section title={t`Vorschläge`} className="mt-10">
            <ul>
              {EXAMPLES.filter(({ task }) => !rows.some(({ name }) => name === task.name)).map(({ title, hint, task }) => (
                <li key={title} className="flex items-center gap-4 border-b border-line py-3 text-sm">
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{title}</span>
                    <span className="block text-xs text-faint">{hint}</span>
                  </span>
                  <Button onClick={() => onEdit({ id: null, start: task })}>{t`Übernehmen`}</Button>
                </li>
              ))}
            </ul>
          </Section>
          <Confirm
            asked={doomed !== null}
            onClose={() => setDoomed(null)}
            title={t`${doomed?.name ?? ''} löschen?`}
            text={t`Die Aufgabe läuft dann nicht mehr.`}
            action={t`Löschen`}
            onConfirm={() => remove.mutateAsync(doomed!.id).then(() => undefined, complain)}
          />
        </>
      )}
    </Loaded>
  )
}
