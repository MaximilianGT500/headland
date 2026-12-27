import { useDeferredValue, useMemo, useRef, type KeyboardEvent } from 'react'
import { cx } from './cx.ts'

type Kind = 'plain' | 'faint' | 'key' | 'value'

const LOOK: Record<Kind, string> = { plain: 'text-soft', faint: 'text-faint', key: 'text-ink', value: 'text-soft' }
const COLOR_LIMIT = 200_000

export function tokensOf(line: string, language: 'data' | 'json' | 'plain'): [kind: Kind, text: string][] {
  if (language === 'plain') return [['plain', line]]
  if (/^\s*(?:#|\/\/|;|!)/.test(line)) return [['faint', line]]
  const match =
    language === 'json' ? /^(\s*"(?:\\.|[^"\\])*"\s*:)(.*)$/.exec(line) : /^(\s*(?:- )?[^\s=:#[][^=:#]*?\s*[:=])(.*)$/.exec(line)
  if (match)
    return [
      ['key', match[1]!],
      ['value', match[2]!],
    ]
  return /^\s*\[/.test(line) ? [['key', line]] : [['plain', line]]
}

export const languageOf = (name: string) =>
  /\.json5?$|\.mcmeta$/i.test(name) ? 'json' : /\.(?:ya?ml|toml|properties|conf|cfg|ini|txt|snbt|secret)$/i.test(name) ? 'data' : 'plain'

export function Editor({
  value,
  onChange,
  onSave,
  name,
  readOnly = false,
  className,
}: {
  value: string
  onChange: (value: string) => void
  onSave: () => void
  name: string
  readOnly?: boolean
  className?: string
}) {
  const paper = useRef<HTMLDivElement>(null)
  const numbers = useRef<HTMLDivElement>(null)
  const shown = useDeferredValue(value)
  const language = languageOf(name)
  const lines = useMemo(() => shown.split('\n'), [shown])
  const painted = value.length <= COLOR_LIMIT && language !== 'plain'

  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const field = event.currentTarget
    if (event.key.toLowerCase() === 's' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      onSave()
    }
    if (event.key === 'Tab' && !event.shiftKey && !readOnly) {
      event.preventDefault()
      const { selectionStart, selectionEnd } = field
      onChange(`${value.slice(0, selectionStart)}  ${value.slice(selectionEnd)}`)
      requestAnimationFrame(() => field.setSelectionRange(selectionStart + 2, selectionStart + 2))
    }
    if (event.key === 'Escape') field.blur()
  }

  return (
    <div
      className={cx(
        'flex min-h-0 overflow-hidden rounded-md border border-edge font-mono text-xs leading-5 focus-within:border-faint',
        className,
      )}
    >
      <div
        ref={numbers}
        aria-hidden="true"
        className="num shrink-0 overflow-hidden border-r border-line py-3 text-right text-faint select-none"
      >
        <div className="px-3">
          {lines.map((_, index) => (
            <div key={index}>{index + 1}</div>
          ))}
          <div className="h-10" />
        </div>
      </div>
      <div className="relative min-w-0 flex-1">
        {painted && (
          <div ref={paper} aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            <pre className="w-max min-w-full px-3 py-3">
              {lines.map((line, index) => (
                <div key={index} className="h-5">
                  {tokensOf(line, language).map(([kind, text], at) => (
                    <span key={at} className={LOOK[kind]}>
                      {text}
                    </span>
                  ))}
                </div>
              ))}
            </pre>
          </div>
        )}
        <textarea
          value={value}
          readOnly={readOnly}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKey}
          onScroll={(event) => {
            const { scrollLeft, scrollTop } = event.currentTarget
            if (paper.current) paper.current.scrollTo(scrollLeft, scrollTop)
            if (numbers.current) numbers.current.scrollTop = scrollTop
          }}
          wrap="off"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          aria-label={name}
          className={cx(
            'absolute inset-0 size-full resize-none overflow-auto bg-transparent px-3 py-3 text-xs leading-5 whitespace-pre caret-ink outline-hidden',
            painted && 'text-transparent selection:bg-bright/25 selection:text-transparent',
          )}
        />
      </div>
    </div>
  )
}
