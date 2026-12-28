import { replaceOutside } from '../../web/src/lib/api.ts'
import { t } from '../../web/src/lib/i18n.ts'
import { notify } from '../../web/src/ui/overlay.tsx'
import { addressOf, recording } from './data.ts'
import { NOTE, replay } from './replay.ts'
import { Wire } from './wire.ts'

const NOWHERE = 'data:,'

class DeadUpload {
  readonly upload: { onprogress: ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = {
    onprogress: null,
  }
  readonly status = 400
  readonly response = { error: '', text: NOTE }
  responseType = ''
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null

  open() {}
  abort() {}
  send() {
    setTimeout(() => this.onload?.(), 300)
  }
}

function submitWithoutFormPermission() {
  addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest('button')
    if (!button || button.type !== 'submit' || button.disabled || !button.form) return
    event.preventDefault()
    const { form } = button
    if (form.reportValidity()) form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: button }))
  })
}

function keepLinksInside() {
  addEventListener('click', (event) => {
    const link = (event.target as Element | null)?.closest('a')
    const address = link?.getAttribute('href')
    if (!link || !address || address.startsWith('#') || event.defaultPrevented) return
    event.preventDefault()
    if (address.startsWith('/')) location.hash = address.slice(1)
    else notify(t`Das ist nur eine Demo`, t`In deiner Installation führt dieser Link zu ${new URL(link.href).hostname}.`)
  })
}

export function buildFrame() {
  globalThis.fetch = replay as typeof fetch
  globalThis.WebSocket = Wire as unknown as typeof WebSocket
  globalThis.XMLHttpRequest = DeadUpload as unknown as typeof XMLHttpRequest
  replaceOutside({
    picture: (path) => {
      const name =
        recording.pictures[
          path
            .replace(/([?&])v=\d+&?/, '$1')
            .replace(/([?&])at=\d+&?/, '$1')
            .replace(/[?&]$/, '')
        ]
      return name ? addressOf(name) : NOWHERE
    },
    save: () => notify(t`Das ist nur eine Demo`, t`Downloads gibt es erst in deiner eigenen Installation.`),
  })
  submitWithoutFormPermission()
  keepLinksInside()
}
