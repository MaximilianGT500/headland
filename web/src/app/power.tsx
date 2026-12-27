import { may } from '@shared/rights.ts'
import type { PowerAction, Server, ServerState } from '@shared/types.ts'
import { CirclePower, Play, RotateCw, Square } from 'lucide-react'
import { send, useSend } from '../lib/api.ts'
import { t } from '../lib/i18n.ts'
import { Button, Tip } from '../ui/controls.tsx'
import { complain, Confirm } from '../ui/overlay.tsx'

export const isUp = ({ state }: Pick<Server, 'state'>) => state === 'running' || state === 'starting' || state === 'stopping'

export function usePower(id: string) {
  const power = useSend((action: PowerAction) => send('POST', `servers/${id}/power`, { action }), ['servers', `servers/${id}`])
  return { busy: power.isPending, act: (action: PowerAction) => power.mutate(action, { onError: complain }) }
}

export function PowerButtons({ server, solid = false }: { server: Server; solid?: boolean }) {
  const { busy, act } = usePower(server.id)
  if (!may(server, 'power') || server.held === 'locked' || server.state === 'installing' || server.state === 'broken') return null
  const running = server.state === 'running' || server.state === 'starting'
  return (
    <>
      {running && (
        <Button icon={<RotateCw size={14} />} onClick={() => act('restart')} disabled={busy || server.state === 'starting'}>
          {t`Neu starten`}
        </Button>
      )}
      {server.state === 'sleeping' && (
        <Button icon={<Square size={14} />} onClick={() => act('stop')} disabled={busy}>
          {t`Ausschalten`}
        </Button>
      )}
      {running && (
        <Button icon={<Square size={14} />} onClick={() => act('stop')} disabled={busy}>
          {t`Stoppen`}
        </Button>
      )}
      {server.state === 'stopping' && (
        <Confirm
          trigger={
            <Button look="danger" icon={<CirclePower size={14} />}>
              {t`Sofort beenden`}
            </Button>
          }
          title={t`${server.name} sofort beenden?`}
          text={t`Der Server speichert dann nicht mehr. Die letzten Minuten auf der Welt können fehlen.`}
          action={t`Sofort beenden`}
          onConfirm={() => act('kill')}
        />
      )}
      {!isUp(server) && (
        <Button look={solid ? 'solid' : 'line'} icon={<Play size={14} />} onClick={() => act('start')} busy={busy}>
          {server.state === 'sleeping' ? t`Aufwecken` : t`Starten`}
        </Button>
      )}
    </>
  )
}

const RESTING = new Set<ServerState>(['installing', 'broken', 'stopping', 'moving', 'away'])

export function PowerIcon({ server }: { server: Server }) {
  const { busy, act } = usePower(server.id)
  if (!may(server, 'power') || server.held === 'locked' || RESTING.has(server.state)) return null
  const running = isUp(server)
  const text = running ? t`Stoppen` : server.state === 'sleeping' ? t`Aufwecken` : t`Starten`
  return (
    <Tip text={text}>
      <Button
        look="quiet"
        aria-label={`${server.name}: ${text}`}
        busy={busy}
        onClick={(event) => {
          event.stopPropagation()
          act(running ? 'stop' : 'start')
        }}
        icon={running ? <Square size={14} /> : <Play size={14} />}
      />
    </Tip>
  )
}
