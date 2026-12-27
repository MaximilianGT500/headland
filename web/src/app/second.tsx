import { useMemo, useState } from 'react'
import { encode } from 'uqr'
import { fieldsOf, send, useApi, useSend } from '../lib/api.ts'
import { t } from '../lib/i18n.ts'
import { Button, CopyButton, Field, Input } from '../ui/controls.tsx'
import { Loaded } from '../ui/layout.tsx'
import { complainOutsideFields } from '../ui/overlay.tsx'

function QrCode({ text }: { text: string }) {
  const { size, path } = useMemo(() => {
    const code = encode(text, { border: 2 })
    return { size: code.size, path: code.data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : []))).join('') }
  }, [text])
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={t`QR-Code für deine App`}
      shapeRendering="crispEdges"
      className="size-44 rounded-md bg-white text-black"
    >
      <path d={path} fill="currentColor" />
    </svg>
  )
}

function SecondForm({ onCodes }: { onCodes: (codes: string[]) => void }) {
  const second = useApi<{ secret: string; address: string }>('account/second')
  const [code, setCode] = useState('')
  const turnOn = useSend((secret: string) => send<{ codes: string[] }>('POST', 'account/second', { secret, code }), [])
  const problems = fieldsOf(turnOn.error)
  return (
    <Loaded query={second}>
      {({ secret, address }) => (
        <form
          noValidate
          className="grid grid-cols-1 gap-5"
          onSubmit={(event) => {
            event.preventDefault()
            turnOn.mutate(secret, { onSuccess: ({ codes }) => onCodes(codes), onError: complainOutsideFields })
          }}
        >
          <p className="text-sm text-soft">
            {t`Scann den Code mit einer Authenticator-App. Danach zeigt sie dir alle 30 Sekunden eine neue Zahl.`}
          </p>
          <QrCode text={address} />
          <div className="text-sm">
            <span className="text-faint">{t`Oder tipp den Schlüssel ab`}</span>
            <div className="flex items-center gap-1">
              <span className="font-mono text-xs break-all">{secret}</span>
              <CopyButton text={secret} label={t`Schlüssel kopieren`} />
            </div>
          </div>
          <Field label={t`Zahl aus der App`} error={problems.code}>
            {(id) => (
              <Input
                id={id}
                value={code}
                inputMode="numeric"
                autoComplete="one-time-code"
                aria-invalid={Boolean(problems.code)}
                onChange={(event) => setCode(event.target.value)}
                className="num w-36 font-mono"
              />
            )}
          </Field>
          <div className="flex justify-end">
            <Button type="submit" look="solid" busy={turnOn.isPending}>
              {t`Einschalten`}
            </Button>
          </div>
        </form>
      )}
    </Loaded>
  )
}

export function SecondSteps({ onDone }: { onDone: () => void }) {
  const [codes, setCodes] = useState<string[] | null>(null)
  if (!codes) return <SecondForm onCodes={setCodes} />
  return (
    <>
      <h2 className="font-medium">{t`Deine Notfallcodes`}</h2>
      <p className="mt-1 text-sm text-soft">
        {t`Ist dein Handy weg, meldest du dich mit einem davon an. Jeder gilt einmal. Sie stehen nur jetzt hier.`}
      </p>
      <ul className="num my-5 grid grid-cols-2 gap-x-6 gap-y-1.5 font-mono text-sm">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex items-center justify-end gap-2">
        <CopyButton text={codes.join('\n')} label={t`Alle kopieren`} />
        <Button look="solid" onClick={onDone}>
          {t`Ich habe sie gesichert`}
        </Button>
      </div>
    </>
  )
}
