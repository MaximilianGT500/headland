import { Bold, Italic, Plus, X } from 'lucide-react'
import { type Announcement, BARS, BAR_TONES, type BarColor, lettersOf, MOST_COLORS, WAY_IDS, WAYS } from '@shared/stage.ts'
import { GRADIENTS } from '../charts/tones.ts'
import { say, t } from '../lib/i18n.ts'
import { Button, Field, Input, Select, Textarea, Tip } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Scene } from '../ui/scene.tsx'

export const FRESH_CALL: Announcement = {
  way: 'title',
  text: '',
  under: '',
  colors: [...GRADIENTS[0]],
  bold: true,
  italic: false,
  seconds: 5,
  bar: 'white',
}

const BAR_NAMES: Record<BarColor, string> = {
  blue: t`Blau`,
  green: t`Grün`,
  pink: t`Rosa`,
  purple: t`Lila`,
  red: t`Rot`,
  white: t`Weiß`,
  yellow: t`Gelb`,
}
const EXAMPLES: Record<string, string> = { '{player}': 'Emi', '{players}': '3', '{server}': 'Survival' }
const filled = (text: string) => Object.entries(EXAMPLES).reduce((all, [sign, value]) => all.replaceAll(sign, value), text)

export function Painted({ text, colors, className }: { text: string; colors: string[]; className?: string }) {
  return (
    <span className={className}>
      {lettersOf(text, colors).map((letter, index) => (
        <span key={index} style={{ color: letter.color }}>
          {letter.text}
        </span>
      ))}
    </span>
  )
}

function StageView({ wish }: { wish: Announcement }) {
  const { way, under, colors, bold, italic, bar } = wish
  const text = filled(wish.text) || t`Deine Ansage`
  const look = cx(bold && 'font-bold', italic && 'italic')
  return (
    <div
      aria-label={t`So sehen es die Spieler`}
      className="game relative isolate h-56 overflow-hidden rounded-md border border-edge bg-black text-center text-mc-f select-none"
    >
      <span aria-hidden="true" data-theme="blocks" data-shade="dark" className="absolute inset-0 -z-10">
        <Scene scene="night" block={3} moving={false} className="size-full" />
      </span>
      {way === 'bossbar' && (
        <span className="absolute inset-x-0 top-3 grid justify-items-center gap-1 px-4 text-sm">
          <Painted text={text} colors={colors} className={cx('block max-w-full truncate', look)} />
          <span className="block h-1.5 w-56 max-w-full border border-black bg-mc-8">
            <span className="block h-full w-2/3" style={{ background: BAR_TONES[bar] }} />
          </span>
        </span>
      )}
      {way === 'title' && (
        <span className="absolute inset-x-0 top-1/2 grid -translate-y-1/2 gap-1.5 px-4">
          <Painted text={text} colors={colors} className={cx('block truncate text-[34px] leading-10', look)} />
          {under && <span className="block truncate text-lg">{filled(under)}</span>}
        </span>
      )}
      {way === 'actionbar' && (
        <span className="absolute inset-x-0 bottom-11 px-4 text-sm">
          <Painted text={text} colors={colors} className={cx('block truncate', look)} />
        </span>
      )}
      {way === 'chat' && (
        <span className="absolute bottom-11 left-2 grid max-w-[85%] justify-items-start text-left text-sm">
          {text.split('\n').map((line, index) => (
            <span key={index} className="bg-black/50 px-1.5">
              <Painted text={line} colors={colors} className={look} />
            </span>
          ))}
        </span>
      )}
      <span aria-hidden="true" className="absolute bottom-2 left-1/2 flex -translate-x-1/2 border border-black bg-black/40">
        {Array.from({ length: 9 }, (_, index) => (
          <span key={index} className={cx('size-6 border', index === 0 ? 'border-2 border-mc-f' : 'border-mc-8')} />
        ))}
      </span>
    </div>
  )
}

export function ColorStops({ colors, onChange }: { colors: string[]; onChange: (colors: string[]) => void }) {
  return (
    <div className="grid gap-2.5">
      <div className="flex flex-wrap items-center gap-2">
        {colors.map((color, index) => (
          <span key={index} className="inline-flex items-center rounded-md border border-edge">
            <input
              type="color"
              aria-label={t`Farbe ${index + 1}`}
              value={color}
              onChange={(event) => onChange(colors.with(index, event.target.value))}
              className="size-8 cursor-pointer bg-transparent p-1"
            />
            {colors.length > 1 && (
              <button
                type="button"
                aria-label={t`Farbe ${index + 1} entfernen`}
                onClick={() => onChange(colors.toSpliced(index, 1))}
                className="pr-1.5 text-faint hover:text-ink"
              >
                <X size={12} />
              </button>
            )}
          </span>
        ))}
        {colors.length < MOST_COLORS && (
          <Tip text={t`Farbe hinzufügen`}>
            <Button aria-label={t`Farbe hinzufügen`} icon={<Plus size={14} />} onClick={() => onChange([...colors, colors.at(-1)!])} />
          </Tip>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {GRADIENTS.map((gradient) => (
          <button
            key={gradient.join('')}
            type="button"
            aria-label={t`Farben ${gradient.join(', ')}`}
            aria-pressed={gradient.join() === colors.join()}
            onClick={() => onChange([...gradient])}
            className="h-5 w-10 rounded-sm border border-edge aria-pressed:outline-2 aria-pressed:outline-offset-1 aria-pressed:outline-ink"
            style={{ background: gradient.length > 1 ? `linear-gradient(90deg, ${gradient.join(', ')})` : gradient[0] }}
          />
        ))}
      </div>
    </div>
  )
}

export function AnnounceFields({
  wish,
  onChange,
  problems,
  stacked = false,
}: {
  wish: Announcement
  onChange: (wish: Announcement) => void
  problems: Record<string, string>
  stacked?: boolean
}) {
  const set = (patch: Partial<Announcement>) => onChange({ ...wish, ...patch })
  return (
    <div className={cx('grid grid-cols-1 gap-x-8 gap-y-5', !stacked && 'lg:grid-cols-2')}>
      <div className="grid content-start gap-5">
        <Field label={t`Wo`} hint={say(WAYS[wish.way].hint)}>
          {(id) => (
            <Select
              id={id}
              label={t`Wo`}
              value={wish.way}
              options={WAY_IDS.map((value) => ({ value, label: say(WAYS[value].title) }))}
              onChange={(way) => set({ way })}
              className="h-9 w-full"
            />
          )}
        </Field>
        <Field label={t`Text`} error={problems['announce.text'] ?? null}>
          {(id) =>
            wish.way === 'chat' ? (
              <Textarea id={id} rows={2} maxLength={300} value={wish.text} onChange={(event) => set({ text: event.target.value })} />
            ) : (
              <Input id={id} maxLength={300} value={wish.text} onChange={(event) => set({ text: event.target.value })} />
            )
          }
        </Field>
        {wish.way === 'title' && (
          <Field label={t`Zeile darunter`}>
            {(id) => (
              <Input
                id={id}
                maxLength={200}
                value={wish.under}
                placeholder={t`Muss nicht sein`}
                onChange={(event) => set({ under: event.target.value })}
              />
            )}
          </Field>
        )}
        <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
          <Field label={t`Farbe`}>{() => <ColorStops colors={wish.colors} onChange={(colors) => set({ colors })} />}</Field>
          <Field label={t`Schnitt`}>
            {() => (
              <span className="flex gap-1.5">
                <Button
                  aria-label={t`Fett`}
                  aria-pressed={wish.bold}
                  icon={<Bold size={14} />}
                  className={wish.bold ? 'bg-raise' : undefined}
                  onClick={() => set({ bold: !wish.bold })}
                />
                <Button
                  aria-label={t`Kursiv`}
                  aria-pressed={wish.italic}
                  icon={<Italic size={14} />}
                  className={wish.italic ? 'bg-raise' : undefined}
                  onClick={() => set({ italic: !wish.italic })}
                />
              </span>
            )}
          </Field>
        </div>
        {(wish.way === 'title' || wish.way === 'bossbar') && (
          <div className="flex flex-wrap gap-x-6 gap-y-4">
            <Field label={t`Wie lange`} error={problems['announce.seconds'] ?? null}>
              {(id) => (
                <span className="flex items-center gap-2.5 text-sm">
                  <Input
                    id={id}
                    inputMode="numeric"
                    value={wish.seconds || ''}
                    onChange={(event) => set({ seconds: Number(event.target.value.replace(/\D/g, '').slice(0, 4)) })}
                    className="num w-20 text-right"
                  />
                  {t`Sekunden`}
                </span>
              )}
            </Field>
            {wish.way === 'bossbar' && (
              <Field label={t`Balken`}>
                {(id) => (
                  <Select
                    id={id}
                    label={t`Balken`}
                    value={wish.bar}
                    options={BARS.map((value) => ({ value, label: BAR_NAMES[value] }))}
                    onChange={(bar) => set({ bar })}
                    className="h-9 min-w-28"
                  />
                )}
              </Field>
            )}
          </div>
        )}
      </div>
      <div>
        <StageView wish={wish} />
        <p className="mt-2 text-xs text-faint">{t`{player}, {players} und {server} füllt Headland aus, wenn eine Aufgabe die Ansage macht.`}</p>
      </div>
    </div>
  )
}
