import { useMemo, useState, type SubmitEvent } from 'react'
import { homeOf, STRUCTURES } from '@shared/finds.ts'
import { atLeast } from '@shared/software.ts'
import type { Found, MapInfo, ServerDetail } from '@shared/types.ts'
import { send, useSend } from '../lib/api.ts'
import { say, t } from '../lib/i18n.ts'
import { useNames } from '../lib/names.ts'
import { Button, Field, Input, Segments, Select } from '../ui/controls.tsx'
import { Combo } from '../ui/combo.tsx'
import { complain, Dialog } from '../ui/overlay.tsx'

type Way = 'structure' | 'biome' | 'spot'

export function Finder({
  server,
  info,
  dimension,
  middle,
  onClose,
  onFound,
}: {
  server: ServerDetail
  info: MapInfo
  dimension: string
  middle: { x: number; z: number }
  onClose: () => void
  onFound: (found: { title: string; x: number; y: number | null; z: number }) => void
}) {
  const able = info.finds && server.state === 'running'
  const [way, setWay] = useState<Way>(info.finds ? 'structure' : 'spot')
  const [from, setFrom] = useState('middle')
  const [spot, setSpot] = useState('')
  const { words } = useNames(server.id)
  const structures = useMemo(
    () =>
      STRUCTURES.filter((entry) => entry.dimension === dimension && atLeast(server.version, entry.since)).map(({ id, title }) => ({
        value: id,
        label: say(title),
      })),
    [dimension, server.version],
  )
  const biomes = useMemo(
    () =>
      Object.entries(words?.biome ?? {})
        .filter(([id]) => homeOf(id) === dimension)
        .map(([id, label]) => ({ value: `minecraft:${id}`, label }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [words, dimension],
  )
  const options = way === 'biome' ? biomes : structures
  const [picked, setPicked] = useState<Record<Way, string>>({ structure: structures[0]?.value ?? '', biome: '', spot: '' })
  const wish = picked[way] || options[0]?.value || ''
  const search = useSend(
    (at: { x: number; z: number }) =>
      send<Found>('POST', `servers/${server.id}/map/find`, { kind: way, id: wish, dimension, x: Math.floor(at.x), z: Math.floor(at.z) }),
    [],
  )
  const numbers = [...spot.matchAll(/-?\d+(?:[.,]\d+)?/g)].map(([text]) => Math.floor(Number(text.replace(',', '.'))))
  const places = [
    { value: 'middle', label: t`Mitte der Karte` },
    { value: 'spawn', label: t`Spawn` },
    ...info.players.filter((player) => player.dimension === dimension).map(({ uuid, name }) => ({ value: uuid, label: name })),
  ]
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    if (way === 'spot') {
      if (numbers.length < 2) return
      const [x, z] = numbers.length > 2 ? [numbers[0]!, numbers[2]!] : [numbers[0]!, numbers[1]!]
      return onFound({ title: t`Gesuchte Stelle`, x, y: numbers.length > 2 ? numbers[1]! : null, z })
    }
    const player = info.players.find(({ uuid }) => uuid === from)
    search.mutate(player ?? (from === 'spawn' ? { x: info.spawn[0], z: info.spawn[1] } : middle), {
      onSuccess: ({ x, y, z }) => onFound({ title: options.find(({ value }) => value === wish)!.label, x, y, z }),
      onError: complain,
    })
  }
  return (
    <Dialog open onClose={onClose} title={t`In der Welt suchen`}>
      <form noValidate onSubmit={submit} className="grid grid-cols-1 gap-5">
        {info.finds && (
          <div>
            <Segments
              label={t`Wonach`}
              value={way}
              options={[
                { value: 'structure', label: t`Bauwerk` },
                { value: 'biome', label: t`Biom` },
                { value: 'spot', label: t`Koordinaten` },
              ]}
              onChange={setWay}
            />
          </div>
        )}
        {way === 'spot' ? (
          <Field label={t`Koordinaten`} hint={t`X und Z, oder X, Y und Z, so wie sie im Spiel stehen.`}>
            {(id) => (
              <Input
                id={id}
                autoFocus
                value={spot}
                placeholder="120 -340"
                onChange={(event) => setSpot(event.target.value)}
                className="num"
              />
            )}
          </Field>
        ) : (
          <>
            <Field label={t`Wonach`}>
              {(id) => <Combo id={id} value={wish} options={options} onChange={(value) => setPicked({ ...picked, [way]: value })} />}
            </Field>
            <Field label={t`Ausgehend von`} hint={t`Der Server sucht von dort aus das nächste. Dabei kann er ein paar Sekunden stocken.`}>
              {(id) => <Select id={id} label={t`Ausgehend von`} value={from} options={places} onChange={setFrom} className="h-9 w-full" />}
            </Field>
          </>
        )}
        <div className="flex items-center justify-between gap-4">
          <p className="text-xs text-wait">{way !== 'spot' && !able ? t`Das geht nur, während der Server läuft.` : null}</p>
          <Button type="submit" look="solid" busy={search.isPending} disabled={way === 'spot' ? numbers.length < 2 : !able || wish === ''}>
            {way === 'spot' ? t`Hinspringen` : t`Suchen`}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
