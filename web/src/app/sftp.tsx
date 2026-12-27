import { Link } from '@tanstack/react-router'
import type { ServerDetail, Sftp } from '@shared/types.ts'
import { send, useApi, useSend } from '../lib/api.ts'
import { rich, say, t } from '../lib/i18n.ts'
import { Button, CopyButton } from '../ui/controls.tsx'
import { Empty, Facts, Loaded } from '../ui/layout.tsx'
import { complain, Dialog } from '../ui/overlay.tsx'
import { has } from './nav.ts'
import { useMe } from './session.tsx'

const folderOf = (name: string) => name.replace(/[/\\]/g, '-').trim()

export const useSftpSwitch = () => useSend((on: boolean) => send<Sftp>('PUT', 'sftp', { on }), ['sftp', 'settings'])

function Copyable({ text }: { text: string }) {
  return (
    <span className="flex items-center gap-1">
      <span className="min-w-0 font-mono text-xs break-all">{text}</span>
      <CopyButton text={text} />
    </span>
  )
}

function SftpFacts({ server, sftp }: { server: ServerDetail; sftp: Sftp }) {
  const me = useMe()
  const host = location.hostname
  const path = encodeURIComponent(folderOf(server.name))
  return (
    <>
      <p className="pb-5 text-sm text-soft">
        {rich(
          t`Damit öffnest du die Dateien in FileZilla, WinSCP oder deinem Editor. Es gilt dein Passwort von hier oder ein <0>SSH-Schlüssel</0>.`,
          [<Link key="keys" to="/konto" className="underline underline-offset-4 hover:text-ink" />],
        )}
      </p>
      <Facts
        items={[
          [t`Adresse`, <Copyable key="address" text={`sftp://${encodeURIComponent(me.name)}@${host}:${sftp.port}/${path}`} />],
          [t`Rechner`, <Copyable key="host" text={host} />],
          [t`Port`, String(sftp.port)],
          [t`Name`, me.name],
          [t`Fingerabdruck`, <Copyable key="print" text={sftp.print} />],
        ]}
      />
      <p className="pt-5 text-xs text-faint">
        {t`Beim ersten Mal zeigt dein Programm den Fingerabdruck. Stimmt er mit dem hier überein, bist du richtig verbunden.`}
      </p>
    </>
  )
}

export function SftpDialog({ server, open, onClose }: { server: ServerDetail; open: boolean; onClose: () => void }) {
  const me = useMe()
  const sftp = useApi<Sftp>('sftp', {}, open)
  const turn = useSftpSwitch()
  return (
    <Dialog open={open} onClose={onClose} title={t`Zugang über SFTP`}>
      <Loaded query={sftp}>
        {(data) =>
          data.on && !data.problem ? (
            <SftpFacts server={server} sftp={data} />
          ) : (
            <Empty
              title={data.problem ? t`SFTP startet nicht` : t`SFTP ist aus`}
              action={
                has(me, 'settings') && (
                  <Button look="solid" busy={turn.isPending} onClick={() => turn.mutate(true, { onError: complain })}>
                    {data.problem ? t`Noch einmal versuchen` : t`Einschalten`}
                  </Button>
                )
              }
            >
              {say(data.problem) ||
                (has(me, 'settings')
                  ? t`Eingeschaltet öffnet es Port ${String(data.port)}. Jede Person sieht nur die Server, die sie verwalten darf.`
                  : t`Bitte einen Administrator, es in den Einstellungen einzuschalten.`)}
            </Empty>
          )
        }
      </Loaded>
    </Dialog>
  )
}
