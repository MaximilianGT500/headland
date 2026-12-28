import { Dialog } from '@base-ui/react/dialog'
import { useNavigate } from '@tanstack/react-router'
import { useState, type KeyboardEvent } from 'react'
import type { Server } from '@shared/types.ts'
import { t } from '../lib/i18n.ts'
import { STATE } from '../lib/words.ts'
import { cx } from '../ui/cx.ts'
import { StatusMark } from '../ui/marks.tsx'
import { adminPages, lowerPages, mainPages, serverPages } from './nav.ts'
import { useMe } from './session.tsx'

interface Goal {
  to: string
  title: string
  server: Server | null
}

const SHOWN = 9

export function Palette({ open, onClose, servers }: { open: boolean; onClose: () => void; servers: Server[] }) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-veil" />
        <Dialog.Popup
          data-sheet="dialog"
          data-ui="sheet"
          className="fixed top-[12dvh] left-1/2 z-50 w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 overflow-hidden rounded-lg border border-edge bg-sheet outline-hidden transition-opacity duration-100 data-ending-style:opacity-0 data-starting-style:opacity-0"
        >
          <Dialog.Title className="sr-only">{t`Springen zu`}</Dialog.Title>
          <Goals servers={servers} onClose={onClose} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function Goals({ servers, onClose }: { servers: Server[]; onClose: () => void }) {
  const me = useMe()
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const [picked, setPicked] = useState(0)
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  const goals: Goal[] = [
    ...servers.map((server) => ({ to: `/server/${server.id}`, title: server.name, server })),
    ...[...mainPages(me), ...lowerPages(me), ...adminPages(me).slice(1)].map((page) => ({ ...page, server: null })),
    ...(words.length > 0 ? servers.flatMap((server) => serverPages(server).map((page) => ({ ...page, server }))) : []),
  ]
  const found = goals
    .filter(({ title, server }) => words.every((word) => `${server?.name ?? ''} ${title}`.toLowerCase().includes(word)))
    .slice(0, SHOWN)
  const go = (goal: Goal | undefined) => {
    if (!goal) return
    onClose()
    void navigate({ to: goal.to })
  }
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setPicked((before) => (before + (event.key === 'ArrowDown' ? 1 : found.length - 1)) % Math.max(1, found.length))
    }
    if (event.key === 'Enter') go(found[picked])
  }
  return (
    <div onKeyDown={onKey}>
      <input
        autoFocus
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          setPicked(0)
        }}
        placeholder={t`Server oder Seite`}
        aria-label={t`Server oder Seite`}
        spellCheck={false}
        className="h-12 w-full border-b border-line bg-transparent px-4 text-base outline-hidden placeholder:text-faint"
      />
      <ul className="p-1.5">
        {found.map((goal, index) => (
          <li key={goal.to + goal.title}>
            <button
              type="button"
              tabIndex={-1}
              onPointerMove={() => setPicked(index)}
              onClick={() => go(goal)}
              className={cx('flex h-10 w-full items-center gap-3 rounded-md px-3 text-left text-sm', index === picked && 'bg-raise')}
            >
              <span className="min-w-0 truncate">
                {goal.server && goal.title !== goal.server.name && <span className="text-soft">{goal.server.name} › </span>}
                {goal.title}
              </span>
              {goal.server && goal.title === goal.server.name && <StatusMark {...STATE[goal.server.state]} className="ml-auto text-xs" />}
            </button>
          </li>
        ))}
        {found.length === 0 && <li className="px-3 py-2.5 text-sm text-soft">{t`Dazu gibt es nichts.`}</li>}
      </ul>
    </div>
  )
}
