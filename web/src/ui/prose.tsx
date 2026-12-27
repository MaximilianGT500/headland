import { useMemo, type ReactNode } from 'react'
import { t } from '../lib/i18n.ts'
import { CopyButton } from './controls.tsx'
import { cx } from './cx.ts'

type Block = { kind: 'text' | 'title'; text: string } | { kind: 'code'; text: string } | { kind: 'list'; ordered: boolean; items: string[] }

const ITEM = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/

export function blocksOf(text: string): Block[] {
  const blocks: Block[] = []
  const lines = text.split('\n')
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!
    if (/^\s*```/.test(line)) {
      const code: string[] = []
      while (++index < lines.length && !/^\s*```/.test(lines[index]!)) code.push(lines[index]!)
      blocks.push({ kind: 'code', text: code.join('\n') })
      continue
    }
    const last = blocks.at(-1)
    const item = ITEM.exec(line)
    if (item) {
      const ordered = item[1] !== undefined
      if (last?.kind === 'list' && last.ordered === ordered) last.items.push(item[2]!)
      else blocks.push({ kind: 'list', ordered, items: [item[2]!] })
      continue
    }
    if (line.trim() === '') {
      blocks.push({ kind: 'text', text: '' })
      continue
    }
    const title = /^#{1,6}\s+(.*)$/.exec(line)
    if (title) blocks.push({ kind: 'title', text: title[1]! })
    else if (last?.kind === 'text' && last.text) last.text += `\n${line}`
    else if (last?.kind === 'list' && /^\s{2,}\S/.test(line)) last.items[last.items.length - 1] += ` ${line.trim()}`
    else blocks.push({ kind: 'text', text: line })
  }
  return blocks.filter((block) => block.kind !== 'text' || block.text !== '')
}

function words(text: string): ReactNode[] {
  return text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).map((part, index) => {
    if (part.startsWith('`') && part.length > 2)
      return (
        <code key={index} className="rounded-sm bg-raise px-1 py-px font-mono text-xs wrap-anywhere">
          {part.slice(1, -1)}
        </code>
      )
    if (part.startsWith('**') && part.length > 4)
      return (
        <strong key={index} className="font-medium">
          {part.slice(2, -2)}
        </strong>
      )
    return part
  })
}

export function Prose({ text, className }: { text: string; className?: string }) {
  const blocks = useMemo(() => blocksOf(text), [text])
  return (
    <div className={cx('grid gap-2.5 text-sm wrap-anywhere', className)}>
      {blocks.map((block, index) => {
        if (block.kind === 'code')
          return (
            <div key={index} className="group relative">
              <pre className="overflow-x-auto rounded-md bg-raise px-3 py-2 pr-10 font-mono text-xs leading-5 whitespace-pre-wrap">
                {block.text}
              </pre>
              <CopyButton text={block.text} label={t`Kopieren`} className="absolute top-0.5 right-0.5 text-soft" />
            </div>
          )
        if (block.kind === 'list') {
          const List = block.ordered ? 'ol' : 'ul'
          return (
            <List key={index} className={cx('grid gap-1 pl-5', block.ordered ? 'list-decimal' : 'list-disc', 'marker:text-faint')}>
              {block.items.map((item, place) => (
                <li key={place}>{words(item)}</li>
              ))}
            </List>
          )
        }
        return (
          <p key={index} className={cx('whitespace-pre-line', block.kind === 'title' && 'font-medium')}>
            {words(block.text)}
          </p>
        )
      })}
    </div>
  )
}
