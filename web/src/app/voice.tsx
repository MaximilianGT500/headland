import { SlidersHorizontal } from 'lucide-react'
import { may } from '@shared/rights.ts'
import type { Job, ServerDetail, VoiceState } from '@shared/types.ts'
import { send, useApi, useSend } from '../lib/api.ts'
import { t } from '../lib/i18n.ts'
import { useGo } from '../lib/search.ts'
import { Button } from '../ui/controls.tsx'
import { Facts, Loaded, Notice, Section } from '../ui/layout.tsx'
import { complain, notify } from '../ui/overlay.tsx'
import { isUp } from './power.tsx'

export function VoiceView({ server }: { server: ServerDetail }) {
  const area = `servers/${server.id}/voice`
  const state = useApi<VoiceState>(area)
  const install = useSend(() => send<{ job: Job }>('POST', area), [area, `servers/${server.id}`, `servers/${server.id}/content`])
  const open = useSend(() => send('POST', `${area}/port`), [area, `servers/${server.id}`])
  const go = useGo()
  return (
    <Section title={t`Mit anderen in der Nähe reden`} first>
      <p className="max-w-prose text-sm text-soft">
        {t`Der Mod Simple Voice Chat überträgt Stimmen im Spiel: Wer nah bei dir steht, ist gut zu hören, wer weggeht, wird leiser. Headland installiert ihn und richtet seinen eigenen Port ein.`}
      </p>
      <Loaded query={state}>
        {({ version, port, open: reachable, file }) =>
          version === null ? (
            <Button className="mt-5" busy={install.isPending} onClick={() => install.mutate(undefined, { onError: complain })}>
              {t`Sprachchat einrichten`}
            </Button>
          ) : (
            <div className="grid gap-5 pt-5">
              {!reachable && (
                <Notice
                  tone="wait"
                  title={t`Port ${String(port)} ist nicht offen`}
                  action={
                    <Button
                      busy={open.isPending}
                      onClick={() =>
                        open.mutate(undefined, {
                          onSuccess: () => notify(t`Port geöffnet`, isUp(server) ? t`Das gilt ab dem nächsten Start.` : undefined),
                          onError: complain,
                        })
                      }
                    >
                      {t`Port öffnen`}
                    </Button>
                  }
                >
                  {t`So kommt keine Stimme an. Headland gibt dem Sprachchat einen freien Port.`}
                </Notice>
              )}
              <Facts
                items={[
                  ['Simple Voice Chat', version || t`Installiert`],
                  [t`Port für Sprache`, `${port}, UDP`],
                ]}
              />
              <p className="max-w-prose text-sm text-soft">
                {t`Leite diesen Port im Router weiter, als UDP. Wer mitreden will, installiert denselben Mod im eigenen Minecraft. Alle anderen spielen ganz normal mit.`}
              </p>
              {!file ? (
                <p className="max-w-prose text-sm text-soft">
                  {t`Reichweite und Gruppen stellst du hier ein, sobald der Server einmal mit dem Mod gestartet ist.`}
                </p>
              ) : (
                may(server, 'files') && (
                  <Button
                    className="w-fit"
                    icon={<SlidersHorizontal size={14} />}
                    onClick={() => go(`/server/${server.id}/dateien`, { file, view: 'formular' })}
                  >
                    {t`Reichweite und Gruppen einstellen`}
                  </Button>
                )
              )}
            </div>
          )
        }
      </Loaded>
    </Section>
  )
}
