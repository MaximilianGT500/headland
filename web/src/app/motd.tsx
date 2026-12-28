import { AlignCenter, Paintbrush } from 'lucide-react'
import { useRef, useState } from 'react'
import { centered, faded } from '@shared/stage.ts'
import type { ServerDetail } from '@shared/types.ts'
import { GRADIENTS } from '../charts/tones.ts'
import { pictureOf } from '../lib/api.ts'
import { t } from '../lib/i18n.ts'
import { motdLines } from '../lib/motd.ts'
import { Button, Textarea, Tip } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Picture } from '../ui/marks.tsx'
import { Dialog } from '../ui/overlay.tsx'
import { ColorStops } from './announce.tsx'

const INK: Record<string, string> = {
  0: 'text-mc-0',
  1: 'text-mc-1',
  2: 'text-mc-2',
  3: 'text-mc-3',
  4: 'text-mc-4',
  5: 'text-mc-5',
  6: 'text-mc-6',
  7: 'text-mc-7',
  8: 'text-mc-8',
  9: 'text-mc-9',
  a: 'text-mc-a',
  b: 'text-mc-b',
  c: 'text-mc-c',
  d: 'text-mc-d',
  e: 'text-mc-e',
  f: 'text-mc-f',
}
const DYES: [code: string, name: string][] = [
  ['0', t`Schwarz`],
  ['1', t`Dunkelblau`],
  ['2', t`Dunkelgrün`],
  ['3', t`Dunkeltürkis`],
  ['4', t`Dunkelrot`],
  ['5', t`Dunkellila`],
  ['6', t`Gold`],
  ['7', t`Grau`],
  ['8', t`Dunkelgrau`],
  ['9', t`Blau`],
  ['a', t`Grün`],
  ['b', t`Türkis`],
  ['c', t`Rot`],
  ['d', t`Rosa`],
  ['e', t`Gelb`],
  ['f', t`Weiß`],
]
const FORMS: [code: string, sign: string, name: string, look: string][] = [
  ['l', 'F', t`Fett`, 'font-bold'],
  ['o', 'K', t`Kursiv`, 'italic'],
  ['n', 'U', t`Unterstrichen`, 'underline'],
  ['m', 'S', t`Durchgestrichen`, 'line-through'],
  ['r', 'x', t`Zurücksetzen`, 'text-faint'],
]
const LONGEST_FADE = 26

export function MotdPreview({ server, text }: { server: ServerDetail; text: string }) {
  return (
    <div
      className="mt-2 flex items-center gap-3 rounded-md border border-line bg-black p-3 text-mc-7"
      aria-label={t`So sieht es in der Serverliste aus`}
    >
      <Picture src={pictureOf(`servers/${server.id}/icon`)} name={server.name} size={52} />
      <div className="game min-w-0 text-[15px] leading-5">
        <div className="truncate text-mc-f">{server.name}</div>
        {motdLines(text).map((parts, line) => (
          <div key={line} className="min-h-5 truncate whitespace-pre">
            {parts.map((part, index) => (
              <span
                key={index}
                className={cx(
                  INK[part.color],
                  part.bold && 'font-bold',
                  part.italic && 'italic',
                  part.underlined && 'underline',
                  part.struck && 'line-through',
                )}
              >
                {part.text}
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

export function MotdEditor({ value, onChange, server }: { value: string; onChange: (value: string) => void; server: ServerDetail }) {
  const field = useRef<HTMLTextAreaElement>(null)
  const [range, setRange] = useState<{ start: number; end: number } | null>(null)
  const [colors, setColors] = useState<string[]>([...GRADIENTS[0]])
  const take = (text: string) => onChange(text.split('\n').slice(0, 2).join('\n'))
  const chosen = () => {
    const { selectionStart = value.length, selectionEnd = value.length } = field.current ?? {}
    return { start: selectionStart, end: selectionEnd }
  }
  const insert = (code: string) => {
    const { start } = chosen()
    take(`${value.slice(0, start)}§${code}${value.slice(start)}`)
    requestAnimationFrame(() => {
      field.current?.focus()
      field.current?.setSelectionRange(start + 2, start + 2)
    })
  }
  const lineOf = ({ start, end }: { start: number; end: number }) => {
    if (end > start) return { start, end }
    const from = value.lastIndexOf('\n', start - 1) + 1
    const until = value.indexOf('\n', start)
    return { start: from, end: until < 0 ? value.length : until }
  }
  const middle = () => {
    const { start, end } = lineOf({ start: chosen().start, end: chosen().start })
    take(value.slice(0, start) + centered(value.slice(start, end)) + value.slice(end))
  }
  const part = range && value.slice(range.start, range.end)
  const painted = part ? faded(part, colors, /§l/i.test(part) ? '§l' : '') : ''
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-1">
        {DYES.map(([code, name]) => (
          <Tip key={code} text={name}>
            <button
              type="button"
              aria-label={name}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => insert(code)}
              className={cx('size-5 rounded-sm border border-edge hover:border-ink', INK[code])}
              style={{ background: 'currentColor' }}
            />
          </Tip>
        ))}
      </div>
      <div className="mb-2 flex flex-wrap items-center gap-1">
        {FORMS.map(([code, sign, name, look]) => (
          <Tip key={code} text={name}>
            <Button
              look="quiet"
              aria-label={name}
              className={cx('size-7 px-0 first:-ml-2', look)}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => insert(code)}
            >
              {sign}
            </Button>
          </Tip>
        ))}
        <span className="ml-auto flex gap-1.5">
          <Button icon={<AlignCenter size={14} />} onPointerDown={(event) => event.preventDefault()} onClick={middle}>
            {t`Mittig`}
          </Button>
          <Button
            icon={<Paintbrush size={14} />}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => setRange(lineOf(chosen()))}
          >
            {t`Verlauf¦Farbe`}
          </Button>
        </span>
      </div>
      <Textarea
        ref={field}
        aria-label={t`Text in der Serverliste`}
        value={value}
        rows={2}
        spellCheck={false}
        onChange={(event) => take(event.target.value)}
        className="min-h-16 font-mono text-xs"
      />
      <MotdPreview server={server} text={value} />
      <Dialog open={range !== null} onClose={() => setRange(null)} title={t`Farbverlauf`}>
        <div className="grid gap-5">
          <ColorStops colors={colors} onChange={setColors} />
          <MotdPreview server={server} text={painted || ' '} />
          <p className="text-xs text-faint">
            {(part?.replace(/§./g, '').length ?? 0) > LONGEST_FADE
              ? t`Das ist ein langer Text. Jede Farbe kostet zwei Zeichen, Minecraft zeigt nur etwa 59 ohne Farben je Zeile.`
              : t`Die Serverliste kennt 16 Farben. Headland nimmt zu jedem Zeichen die nächste davon.`}
          </p>
          <div className="flex justify-end">
            <Button
              look="solid"
              disabled={!part?.trim()}
              onClick={() => {
                take(value.slice(0, range!.start) + painted + value.slice(range!.end))
                setRange(null)
              }}
            >
              {t`Einfärben`}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  )
}
