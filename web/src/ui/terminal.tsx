import { ArrowDown } from 'lucide-react'
import { memo, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import type { LogLine, Paint } from '../lib/ansi.ts'
import { count } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { Button } from './controls.tsx'
import { cx } from './cx.ts'

const PAINT: Record<Paint, string | undefined> = {
  plain: undefined,
  good: 'text-good',
  wait: 'text-wait',
  fail: 'text-fail',
  faint: 'text-faint',
  soft: 'text-soft',
}

const Row = memo(function Row({ line, ask }: { line: LogLine; ask: string | undefined }) {
  return (
    <div
      className={cx('group flex gap-3 hover:bg-sheet', line.weight === 'warn' && 'text-wait', line.weight === 'error' && 'text-fail')}
      title={line.head || undefined}
    >
      <span className="num w-16 shrink-0 text-faint select-none max-sm:hidden">{line.time}</span>
      <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">
        {line.spans.map((span, index) => (
          <span key={index} className={cx(PAINT[span.paint], span.bold && 'font-medium')}>
            {span.text}
          </span>
        ))}
      </span>
      {ask && line.time && line.weight !== 'info' && (
        <button
          type="button"
          tabIndex={-1}
          data-ask={line.seq}
          className={cx(
            'shrink-0 self-start rounded-sm px-1.5 font-sans text-soft opacity-0 select-none group-hover:opacity-100 hover:text-ink',
            line.weight === 'error' && 'pointer-coarse:opacity-100',
          )}
        >
          {ask}
        </button>
      )}
    </div>
  )
})

const BLOCK = 50
const LINE = 20

const Block = memo(
  function Block({ lines, live, ask }: { lines: LogLine[]; live: boolean; ask: string | undefined }) {
    return (
      <div style={live ? undefined : { contentVisibility: 'auto', containIntrinsicSize: `auto ${lines.length * LINE}px` }}>
        {lines.map((line) => (
          <Row key={line.seq} line={line} ask={ask} />
        ))}
      </div>
    )
  },
  (before, after) =>
    before.live === after.live &&
    before.ask === after.ask &&
    before.lines.length === after.lines.length &&
    before.lines[0] === after.lines[0] &&
    before.lines.at(-1) === after.lines.at(-1),
)

function blocksOf(lines: LogLine[]) {
  const blocks: { id: number; lines: LogLine[] }[] = []
  for (const line of lines) {
    const id = Math.floor(line.seq / BLOCK)
    const last = blocks.at(-1)
    if (last?.id === id) last.lines.push(line)
    else blocks.push({ id, lines: [line] })
  }
  return blocks
}

export interface TerminalAsk {
  label: string
  onAsk: (seq: number) => void
}

export function Terminal({
  lines,
  empty,
  ask,
  className,
}: {
  lines: LogLine[]
  empty: ReactNode
  ask?: TerminalAsk | undefined
  className?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const [stuck, setStuck] = useState(true)
  const [seen, setSeen] = useState(0)
  const last = lines.at(-1)?.seq ?? 0
  const blocks = blocksOf(lines)

  useLayoutEffect(() => {
    if (stuck && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [lines, stuck])

  const onScroll = () => {
    const element = box.current
    if (!element) return
    const down = element.scrollHeight - element.scrollTop - element.clientHeight < 24
    if (down === stuck) return
    setStuck(down)
    if (!down) setSeen(last)
  }

  const onClick = (event: MouseEvent) => {
    const seq = (event.target as Element).closest<HTMLElement>('[data-ask]')?.dataset['ask']
    if (seq) ask?.onAsk(Number(seq))
  }

  return (
    <div className={cx('relative min-h-0', className)}>
      <div
        ref={box}
        role="log"
        aria-label={t`Konsole`}
        aria-live="off"
        tabIndex={0}
        onScroll={onScroll}
        onClick={onClick}
        className="h-full overflow-y-auto overscroll-contain py-3 font-mono text-xs leading-5 focus-visible:-outline-offset-2"
      >
        {blocks.length > 0
          ? blocks.map(({ id, lines: part }, index) => <Block key={id} lines={part} live={index >= blocks.length - 2} ask={ask?.label} />)
          : empty}
      </div>
      {!stuck && (
        <Button
          className="absolute right-4 bottom-3 bg-ground"
          icon={<ArrowDown size={14} />}
          onClick={() => {
            setStuck(true)
            if (box.current) box.current.scrollTop = box.current.scrollHeight
          }}
        >
          {last > seen ? t`${count(last - seen)} neue Zeilen` : t`Ans Ende`}
        </Button>
      )}
    </div>
  )
}

export function Prompt({
  onSend,
  complete,
  disabled,
  placeholder,
}: {
  onSend: (text: string) => void
  complete: (text: string) => { start: number; options: string[]; hint: string | null }
  disabled: boolean
  placeholder: string
}) {
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState(0)
  const history = useRef<string[]>([])
  const back = useRef(-1)
  const field = useRef<HTMLInputElement>(null)
  const { start, options, hint } = complete(text)
  const shown = open && options.length > 0

  const take = (option: string) => {
    setText(`${text.slice(0, start)}${option} `)
    setPicked(0)
    field.current?.focus()
  }
  const submit = () => {
    const command = text.trim()
    if (!command) return
    history.current = [command, ...history.current.filter((entry) => entry !== command)].slice(0, 50)
    back.current = -1
    onSend(command)
    setText('')
    setOpen(false)
  }
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Tab' && options.length > 0 && text) {
      event.preventDefault()
      take((shown ? options[picked] : undefined) ?? options[0]!)
      setOpen(true)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      submit()
      return
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      setOpen(false)
      return
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    const step = event.key === 'ArrowUp' ? 1 : -1
    if (shown && text) {
      setPicked((before) => (before - step + options.length) % options.length)
      return
    }
    back.current = Math.max(-1, Math.min(history.current.length - 1, back.current + step))
    setText(history.current[back.current] ?? '')
    setOpen(false)
  }

  return (
    <div className="relative">
      {shown && text && (
        <ul
          aria-label={t`Vorschläge`}
          className="absolute bottom-full left-0 z-20 mb-1.5 max-h-56 min-w-44 overflow-y-auto rounded-lg border border-edge bg-sheet p-1 font-mono text-xs shadow-2xl shadow-shade"
        >
          {options.map((option, index) => (
            <li key={option}>
              <button
                type="button"
                tabIndex={-1}
                ref={index === picked ? (element) => element?.scrollIntoView({ block: 'nearest' }) : undefined}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => take(option)}
                className={cx('w-full rounded-md px-3 py-1 text-left', index === picked ? 'bg-raise text-ink' : 'text-soft')}
              >
                {option}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div
        data-ui="field"
        className="flex items-center gap-2 rounded-md border border-edge pr-1 pl-3 font-mono text-sm focus-within:border-faint hover:border-faint"
      >
        <span className="text-faint select-none">/</span>
        <div className="relative min-w-0 flex-1">
          {hint && (
            <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center truncate whitespace-pre text-faint">{`${text.replace(/./g, ' ')}${hint}`}</span>
          )}
          <input
            ref={field}
            value={text}
            disabled={disabled}
            onChange={(event) => {
              setText(event.target.value.replace(/^\//, ''))
              setOpen(true)
              setPicked(0)
              back.current = -1
            }}
            onKeyDown={onKey}
            onBlur={() => setOpen(false)}
            placeholder={placeholder}
            aria-label={t`Befehl`}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            className="relative h-9 w-full bg-transparent outline-hidden placeholder:text-faint disabled:text-faint"
          />
        </div>
        <Button look="quiet" className="h-7" disabled={disabled || !text.trim()} onClick={submit}>
          {t`Senden`}
        </Button>
      </div>
    </div>
  )
}
