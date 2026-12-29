import { amountOf, type GameKind, GAMES, placeOf, type Rank, ranked } from '@shared/contests.ts'
import { count } from '../lib/format.ts'
import { say, t } from '../lib/i18n.ts'
import { Face } from '../ui/marks.tsx'

export function goalOf(kind: GameKind, thing: string): string {
  const { needs, title } = GAMES[kind]
  if (!needs) return say(title)
  return needs === 'entity' ? t`Besiegen: ${thing}` : needs === 'block' ? t`Abbauen: ${thing}` : t`Herstellen: ${thing}`
}

export const scoreFor = (kind: GameKind, value: number) => (GAMES[kind].needs ? count(value) : say(amountOf({ kind }, value, '')))

export function Ranks({ kind, ranks, most }: { kind: GameKind; ranks: Rank[]; most: number }) {
  const list = ranked(ranks)
  if (list.length === 0) return <p className="border-t border-line py-4 text-sm text-soft">{t`Noch hat niemand etwas geschafft.`}</p>
  return (
    <ol className="border-t border-line">
      {list.slice(0, most).map(({ uuid, name, value }, index) => (
        <li key={uuid} className="flex items-center gap-3 border-b border-line py-2.5 text-sm">
          <span className="num w-6 text-faint">{placeOf(list, index)}</span>
          <Face uuid={uuid} name={name} size={20} />
          <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
          <span className="num text-soft">{scoreFor(kind, value)}</span>
        </li>
      ))}
    </ol>
  )
}
